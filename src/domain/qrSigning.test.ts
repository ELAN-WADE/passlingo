import test from 'node:test';
import assert from 'node:assert/strict';
import { signTicketToken, verifyTicketToken } from './qrSigning';
import { DomainError } from './errors';

test('signed QR tokens verify cleanly and reject tampering or wrong secret', () => {
  const secret = 'test-signing-key-value';
  const token = signTicketToken(
    { bookingId: 'bkg_abc123', reference: 'PSL-9K4M2P', eventId: 'evt_lagos' },
    secret,
  );

  const verified = verifyTicketToken(token, secret);
  assert.equal(verified.bookingId, 'bkg_abc123');
  assert.equal(verified.reference, 'PSL-9K4M2P');
  assert.equal(verified.eventId, 'evt_lagos');

  // Tampering with reference must fail verification.
  const tampered = token.replace('PSL-9K4M2P', 'PSL-FAKE00');
  assert.throws(
    () => verifyTicketToken(tampered, secret),
    (err: unknown) => err instanceof DomainError && err.code === 'INVALID_SIGNATURE',
  );

  // Wrong signing secret must fail verification.
  assert.throws(
    () => verifyTicketToken(token, 'other-signing-key'),
    (err: unknown) => err instanceof DomainError && err.code === 'INVALID_SIGNATURE',
  );
});
