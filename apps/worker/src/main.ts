import { pino } from 'pino';
import { ConfigError } from '@aera/config';
import { startWorker, type RunningWorker } from './run.js';

let running: RunningWorker;
try {
  running = await startWorker({
    env: process.env,
    logDestination: pino.destination({ dest: 1, sync: false }),
  });
} catch (error) {
  if (!(error instanceof ConfigError)) throw error;
  process.stderr.write(`${error.message}\n`);
  // EX_CONFIG from sysexits.h, as in the cron service.
  process.exit(78);
}

let stopping = false;
async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  try {
    await running.stop();
    process.exit(0);
  } catch (error) {
    process.stderr.write(`shutdown failed: ${String(error)}\n`);
    process.exit(1);
  }
}

process.on('SIGTERM', () => void shutdown());
process.on('SIGINT', () => void shutdown());
