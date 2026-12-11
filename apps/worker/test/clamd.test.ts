import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseReply, scanFile, ScanError, type ClamdOptions } from '../src/media/clamd.js';
import { eicar, pdf, zipOf } from './media-fixtures.js';

/**
 * The virus scan against the real clamd from docker-compose.yml, and against
 * small stand-ins for the ways a scan can go wrong.
 */

const clamd: ClamdOptions = {
  host: process.env.CLAMAV_HOST ?? '127.0.0.1',
  port: Number(process.env.CLAMAV_PORT ?? '3310'),
  timeoutMs: 60_000,
};

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

async function tempFile(name: string, data: Buffer): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'aera-clamd-'));
  cleanups.push(() => rm(folder, { recursive: true, force: true }));
  const file = join(folder, name);
  await writeFile(file, data);
  return file;
}

/** A stand-in for clamd that does what `answer` says with each connection. */
async function standIn(answer: (socket: Socket) => void): Promise<ClamdOptions> {
  const sockets = new Set<Socket>();
  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
    answer(socket);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  return { host: '127.0.0.1', port: address.port, timeoutMs: 2_000 };
}

describe('reading the answer of clamd', () => {
  it('knows clean and found, with or without the closing zero byte', () => {
    expect(parseReply('stream: OK\0')).toEqual({ clean: true });
    expect(parseReply('stream: OK\n')).toEqual({ clean: true });
    expect(parseReply('stream: Win.Test.EICAR_HDB-1 FOUND\0')).toEqual({
      clean: false,
      signature: 'Win.Test.EICAR_HDB-1',
    });
  });

  it('never takes anything else for clean', () => {
    for (const reply of ['', 'INSTREAM size limit exceeded. ERROR\0', 'stream: ', 'OK']) {
      expect(() => parseReply(reply)).toThrow(ScanError);
    }
  });
});

describe('scanning a file', () => {
  it('passes clean files', async () => {
    expect(await scanFile(await tempFile('a.pdf', pdf()), clamd)).toEqual({ clean: true });
    expect(
      await scanFile(await tempFile('b.zip', zipOf('liesmich.txt', Buffer.from('Hallo'))), clamd),
    ).toEqual({ clean: true });
  });

  it('finds the test virus, also inside an archive', async () => {
    expect(await scanFile(await tempFile('eicar.com', eicar()), clamd)).toEqual({
      clean: false,
      signature: 'Eicar-Test-Signature',
    });
    expect(await scanFile(await tempFile('c.zip', zipOf('eicar.com', eicar())), clamd)).toEqual({
      clean: false,
      signature: 'Eicar-Test-Signature',
    });
  });

  it('scans files larger than one chunk', async () => {
    const large = Buffer.alloc(300 * 1024, 7);
    expect(await scanFile(await tempFile('gross.bin', large), clamd)).toEqual({ clean: true });
  });

  it('fails when clamd cannot be reached', async () => {
    // A port that was free a moment ago refuses the connection.
    const probe = createServer();
    await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
    const { port } = probe.address() as { port: number };
    await new Promise<void>((resolve) => probe.close(() => resolve()));
    const file = await tempFile('a.pdf', pdf());
    await expect(scanFile(file, { ...clamd, port })).rejects.toThrow(
      /virus scan failed: connect ECONNREFUSED/,
    );
  });

  it('fails when clamd does not answer in time', async () => {
    const silent = await standIn(() => {});
    const file = await tempFile('a.pdf', pdf());
    await expect(scanFile(file, { ...silent, timeoutMs: 300 })).rejects.toThrow(
      'virus scan timed out',
    );
  });

  it('fails on an answer that is neither clean nor found', async () => {
    const refusing = await standIn((socket) => {
      socket.once('data', () => socket.end('INSTREAM size limit exceeded. ERROR\0'));
    });
    const file = await tempFile('a.pdf', pdf());
    await expect(scanFile(file, refusing)).rejects.toThrow(/unexpected answer from clamd/);
  });

  it('reads the answer even when clamd closes before it has the whole file', async () => {
    // Real clamd does this past its size limit; the client is still writing.
    const refusing = await standIn((socket) => {
      socket.end('INSTREAM size limit exceeded. ERROR\0');
    });
    const file = await tempFile('big.pdf', Buffer.concat([pdf(), Buffer.alloc(256 * 1024)]));
    for (let round = 0; round < 20; round += 1) {
      await expect(scanFile(file, refusing)).rejects.toThrow(
        /unexpected answer from clamd: INSTREAM size limit exceeded/,
      );
    }
  });

  it('fails when the file cannot be read', async () => {
    const silent = await standIn(() => {});
    await expect(scanFile(join(tmpdir(), 'aera-gibt-es-nicht.pdf'), silent)).rejects.toThrow(
      /virus scan failed: ENOENT/,
    );
  });
});
