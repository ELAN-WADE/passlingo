export type DomainErrorCode =
  | 'SOLD_OUT'
  | 'INSUFFICIENT_SEATS'
  | 'INVALID_QUANTITY'
  | 'INVALID_MONEY'
  | 'INVALID_TRANSITION'
  | 'INVALID_INPUT'
  | 'NOT_FOUND'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'CONFLICT'
  | 'OFFER_EXPIRED'
  | 'HOLD_EXPIRED'
  | 'TICKET_ALREADY_USED'
  | 'INVALID_SIGNATURE'
  | 'EVENT_NOT_PUBLISHED'
  | 'ALREADY_ON_WAITLIST';

export class DomainError extends Error {
  readonly code: DomainErrorCode;
  readonly httpStatus: number;
  readonly details?: Record<string, unknown>;

  constructor(
    code: DomainErrorCode,
    message: string,
    httpStatus = 400,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.details = details;
  }
}
