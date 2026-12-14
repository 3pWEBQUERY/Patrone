import { createTestModeTools } from '@aera/payments/test-mode';

/**
 * Deletes the test clocks the tests left in the sandbox, and with them their
 * customers and subscriptions (F-82). Runs before the tests, for what a
 * broken run left behind, and after them.
 */
export default async function clearClocks(): Promise<void> {
  const key = process.env.STRIPE_SECRET_KEY;
  if (key === undefined || key === '') throw new Error('STRIPE_SECRET_KEY is not set');
  const cleared = await createTestModeTools(key).clearClocks(new Date());
  process.stdout.write(`Test clocks deleted in the sandbox: ${cleared}\n`);
}
