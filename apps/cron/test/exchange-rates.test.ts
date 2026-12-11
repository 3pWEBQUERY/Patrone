import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from '@aera/db';
import { createTestDatabase, type TestDatabase } from '@aera/db/testing';
import { EXIT, runCli } from '../src/cli.js';
import { ExchangeRatesError, fetchExchangeRates, parseEcbRates } from '../src/exchange-rates.js';

/**
 * The reference rates of the ECB (F-10). The tests never reach the bank:
 * the file below has the shape of eurofxref-daily.xml, and fetch answers
 * from it.
 */

const DAILY = `<?xml version="1.0" encoding="UTF-8"?>
<gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref">
	<gesmes:subject>Reference rates</gesmes:subject>
	<gesmes:Sender>
		<gesmes:name>European Central Bank</gesmes:name>
	</gesmes:Sender>
	<Cube>
		<Cube time='2026-12-10'>
			<Cube currency='USD' rate='1.0512'/>
			<Cube currency='JPY' rate='162.39'/>
			<Cube currency='CHF' rate='0.9365'/>
			<Cube currency='GBP' rate='0.83125'/>
		</Cube>
	</Cube>
</gesmes:Envelope>`;

let testDb: TestDatabase;
let db: Database;

beforeAll(async () => {
  testDb = await createTestDatabase();
  db = createDatabase(testDb.url, { maxConnections: 1 });
});

afterAll(async () => {
  await db.close();
  await testDb.drop();
});

function answering(body: string, status = 200) {
  const asked: string[] = [];
  const fetcher: typeof fetch = async (input) => {
    asked.push(String(input));
    return new Response(body, { status, headers: { 'content-type': 'text/xml' } });
  };
  return { fetcher, asked };
}

describe('parseEcbRates', () => {
  it('reads one euro in each currency, in millionths', () => {
    expect(parseEcbRates(DAILY)).toEqual({
      date: '2026-12-10',
      perEuro: new Map([
        ['USD', 1_051_200n],
        ['JPY', 162_390_000n],
        ['CHF', 936_500n],
        ['GBP', 831_250n],
      ]),
    });
  });

  it('reads double quotes and only the first day', () => {
    const two = `<Cube time="2026-12-10"><Cube currency="USD" rate="1.05"/></Cube>
      <Cube time="2026-12-09"><Cube currency="USD" rate="1.04"/><Cube currency="CHF" rate="0.93"/></Cube>`;
    expect(parseEcbRates(two)).toEqual({
      date: '2026-12-10',
      perEuro: new Map([['USD', 1_050_000n]]),
    });
  });

  it('refuses a file it cannot trust as a whole', () => {
    const day = (rates: string) => `<Cube time='2026-12-10'>${rates}</Cube>`;
    for (const [xml, message] of [
      ['<html>Wartung</html>', /No day/],
      ["<Cube time='2026-13-45'><Cube currency='USD' rate='1.05'/></Cube>", /Not a day/],
      [day(''), /No rates/],
      [day("<Cube currency='usd' rate='1.05'/>"), /Not a currency/],
      [day("<Cube currency='USD' rate='-1.05'/>"), /Not a rate for USD/],
      [day("<Cube currency='USD' rate='0'/>"), /Not a rate for USD/],
      [day("<Cube currency='USD' rate='1.05'/><Cube currency='USD' rate='1.06'/>"), /USD twice/],
    ] as const) {
      expect(() => parseEcbRates(xml), xml).toThrow(message);
    }
  });

  it('leaves out the euro itself', () => {
    const xml =
      "<Cube time='2026-12-10'><Cube currency='EUR' rate='1'/><Cube currency='CHF' rate='0.94'/></Cube>";
    expect([...parseEcbRates(xml).perEuro.keys()]).toEqual(['CHF']);
  });
});

describe('fetchExchangeRates', () => {
  it('stores the day once, however often it is fetched', async () => {
    const { fetcher, asked } = answering(DAILY);
    const store = (rates: Parameters<typeof db.exchangeRates.store>[0]) =>
      db.exchangeRates.store(rates);
    const url = 'https://rates.example.test/eurofxref-daily.xml';
    expect(await fetchExchangeRates(url, fetcher, store)).toEqual({
      date: '2026-12-10',
      currencies: 4,
      stored: 4,
    });
    expect(await fetchExchangeRates(url, fetcher, store)).toEqual({
      date: '2026-12-10',
      currencies: 4,
      stored: 0,
    });
    expect(asked).toEqual([url, url]);
    const latest = await db.exchangeRates.latest();
    expect(latest?.date).toBe('2026-12-10');
    expect(latest?.perEuro.get('CHF')).toBe(936_500n);
  });

  it('fails when the bank does not answer with the file', async () => {
    const { fetcher } = answering('Service Unavailable', 503);
    await expect(
      fetchExchangeRates('https://rates.example.test/x.xml', fetcher, async () => 0),
    ).rejects.toThrow(ExchangeRatesError);
  });
});

describe('aera-cron exchange-rates', () => {
  it('runs as a job and logs what it stored', async () => {
    const log: Record<string, unknown>[] = [];
    const { fetcher, asked } = answering(DAILY.replace('2026-12-10', '2026-12-11'));
    const code = await runCli(['exchange-rates'], {
      env: {
        ...process.env,
        DATABASE_URL: testDb.url,
        LOG_LEVEL: 'info',
        EXCHANGE_RATES_URL: 'https://rates.example.test/eurofxref-daily.xml',
      },
      stdout: () => {},
      stderr: () => {},
      logDestination: { write: (line: string) => void log.push(JSON.parse(line)) },
      fetch: fetcher,
    });
    expect(code).toBe(EXIT.ok);
    expect(asked).toEqual(['https://rates.example.test/eurofxref-daily.xml']);
    expect(log[1]).toMatchObject({
      msg: 'job finished',
      job: 'exchange-rates',
      result: { date: '2026-12-11', currencies: 4, stored: 4 },
    });
  });

  it('fails with exit code 1 on a broken file and stores nothing', async () => {
    const before = await db.exchangeRates.latest();
    const { fetcher } = answering('<html>Wartung</html>');
    const log: Record<string, unknown>[] = [];
    const code = await runCli(['exchange-rates'], {
      env: { ...process.env, DATABASE_URL: testDb.url, LOG_LEVEL: 'info' },
      stdout: () => {},
      stderr: () => {},
      logDestination: { write: (line: string) => void log.push(JSON.parse(line)) },
      fetch: fetcher,
    });
    expect(code).toBe(EXIT.failed);
    expect(log[1]).toMatchObject({ msg: 'job failed', err: { message: 'No day in the file' } });
    expect(await db.exchangeRates.latest()).toEqual(before);
  });
});
