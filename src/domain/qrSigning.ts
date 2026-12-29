import crypto from 'node:crypto';
import { DomainError } from './errors';

export interface SignedTicketPayload {
  version: 'PSL1';
  bookingId: string;
  reference: string;
  eventId: string;
  signature: string;
}

function computeHmac(data: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(data).digest('base64url').slice(0, 24);
}

export function signTicketToken(
  input: { bookingId: string; reference: string; eventId: string },
  secret: string,
): string {
  const body = `PSL1.${input.bookingId}.${input.reference}.${input.eventId}`;
  const signature = computeHmac(body, secret);
  return `${body}.${signature}`;
}

export function verifyTicketToken(token: string, secret: string): SignedTicketPayload {
  if (typeof token !== 'string' || !token.trim()) {
    throw new DomainError('INVALID_SIGNATURE', 'QR ticket payload is empty.', 400);
  }
  const parts = token.trim().split('.');
  if (parts.length !== 5 || parts[0] !== 'PSL1') {
    throw new DomainError('INVALID_SIGNATURE', 'Unrecognized QR ticket format.', 400);
  }
  const [, bookingId, reference, eventId, providedSig] = parts;
  const body = `PSL1.${bookingId}.${reference}.${eventId}`;
  const expectedSig = computeHmac(body, secret);

  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new DomainError(
      'INVALID_SIGNATURE',
      'Ticket signature verification failed. This pass may be forged or tampered with.',
      400,
    );
  }

  return {
    version: 'PSL1',
    bookingId,
    reference,
    eventId,
    signature: providedSig,
  };
}
