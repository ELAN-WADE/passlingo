import crypto from 'node:crypto';

export function createId(prefix: string): string {
  const random = crypto.randomBytes(6).toString('hex');
  return `${prefix}_${random}`;
}

export function createBookingReference(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(6);
  let code = '';
  for (let i = 0; i < 6; i += 1) {
    code += alphabet[bytes[i] % alphabet.length];
  }
  return `PSL-${code}`;
}
