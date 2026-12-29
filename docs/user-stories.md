# User Stories & Acceptance Criteria

## Live Two-Way Travel Interpreter
- **Story**: As a traveler or event attendee, I can speak in Language A or B and hear natural translated audio while reading side-by-side captions.
- **Done when**: WebSocket bridge `/live-translate` streams 16kHz PCM audio to `gemini-4-live-translate`, returns 24kHz PCM playback and live transcripts, lets users switch active speaker direction or swap languages, and saves phrases to SQLite.

## Attendee Booking & Refunds
- **Story**: As an attendee, I can browse events sorted by date/price/availability, reserve seats atomically, pay with simulated checkout before hold expiry, cancel with transparent refund math, and join a FIFO waitlist on sold-out tiers.
- **Done when**: 50 simultaneous buyers for 1 seat yield exactly 1 success and 49 `SOLD_OUT` rejections; cancelling twice releases seats exactly once.

## Organizer Management
- **Story**: As an organizer, I can publish events and ticket tiers and inspect bookings strictly scoped to my own events.
- **Done when**: `/api/organizer/*` rejects non-organizers with `403` and filters rows by `organizer_id`.

## Staff Door Check-In
- **Story**: As door staff, I can verify signed QR passes for events I am assigned to.
- **Done when**: Tampered signatures return `INVALID_SIGNATURE`, unassigned events return `FORBIDDEN`, and repeated scans return `TICKET_ALREADY_USED`.
