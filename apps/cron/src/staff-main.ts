import { runStaffCli } from './staff.js';

// Usage: node dist/staff-main.js <email> <admin|moderator|none> <reason>
process.exitCode = await runStaffCli(process.argv.slice(2), {
  env: process.env,
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
});
