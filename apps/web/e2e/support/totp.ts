import { Secret, TOTP } from 'otpauth';

/** The authenticator app: codes for the key shown during setup. */
export function authenticatorApp(key: string): { codeAt(time: number): string } {
  const totp = new TOTP({
    secret: Secret.fromBase32(key.replace(/\s/g, '')),
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
  });
  return { codeAt: (time) => totp.generate({ timestamp: time }) };
}
