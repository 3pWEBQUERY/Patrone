import { createReadStream } from 'node:fs';
import { createConnection, type Socket } from 'node:net';

/**
 * Virus scan of uploads with clamd (PRD section 12), over its INSTREAM
 * command: the file goes to clamd in chunks, each with its length in four
 * bytes; a length of zero ends it. clamd answers `stream: OK` or
 * `stream: <signature> FOUND`.
 *
 * Anything else, including a closed connection or a timeout, is an error and
 * never counts as clean: the job tries again later.
 */

export interface ClamdOptions {
  readonly host: string;
  readonly port: number;
  /** For the whole scan, from connecting to the answer. */
  readonly timeoutMs: number;
}

export type ScanResult =
  { readonly clean: true } | { readonly clean: false; readonly signature: string };

export class ScanError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'ScanError';
  }
}

const FOUND = /^stream: (.+) FOUND$/;

/** Reads clamd's answer; exported for tests. */
export function parseReply(reply: string): ScanResult {
  const text = reply.replace(/\0+$/, '').trim();
  if (text === 'stream: OK') return { clean: true };
  const found = FOUND.exec(text);
  if (found?.[1]) return { clean: false, signature: found[1] };
  throw new ScanError(`unexpected answer from clamd: ${text.slice(0, 200)}`);
}

function frame(chunk: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(chunk.length, 0);
  return Buffer.concat([length, chunk]);
}

function write(socket: Socket, data: Buffer | string): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.write(data, (error) => (error ? reject(error) : resolve()));
  });
}

export function scanFile(file: string, options: ClamdOptions): Promise<ScanResult> {
  return new Promise((resolve, reject) => {
    const replies: Buffer[] = [];
    let settled = false;
    const finish = (outcome: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      outcome();
    };
    const fail = (error: unknown) =>
      finish(() =>
        reject(
          error instanceof ScanError
            ? error
            : new ScanError(`virus scan failed: ${(error as Error).message}`, { cause: error }),
        ),
      );

    // clamd may answer and close before it has the whole file, for example
    // past its size limit. Writing then fails, but its answer says why: once
    // an answer is there, the close that always follows an error reads it.
    const failUnlessAnswered = (error: unknown) => {
      if (replies.length === 0) fail(error);
    };

    const socket = createConnection({ host: options.host, port: options.port });
    const timer = setTimeout(() => fail(new ScanError('virus scan timed out')), options.timeoutMs);

    socket.on('data', (chunk: Buffer) => replies.push(chunk));
    socket.on('error', failUnlessAnswered);
    socket.on('close', () => {
      try {
        const result = parseReply(Buffer.concat(replies).toString('utf8'));
        finish(() => resolve(result));
      } catch (error) {
        fail(error);
      }
    });
    socket.on('connect', () => {
      void (async () => {
        await write(socket, 'zINSTREAM\0');
        for await (const chunk of createReadStream(file, { highWaterMark: 64 * 1024 })) {
          await write(socket, frame(chunk as Buffer));
        }
        await write(socket, Buffer.alloc(4));
      })().catch(failUnlessAnswered);
    });
  });
}
