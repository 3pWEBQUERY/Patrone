import { runCli } from './cli.js';

// Usage: node dist/main.js <job>. The exit code tells the scheduler how it went.
process.exitCode = await runCli(process.argv.slice(2), {
  env: process.env,
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
});
