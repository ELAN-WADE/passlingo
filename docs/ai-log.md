# AI Engineering Log

## Entry 1 — Initial Capstone Architecture & Live Interpreter Integration
- **What was asked**: Build a live two-way travel interpreter (`gemini-4-live-translate`) paired with the Event Ticketing and Booking Course Capstone (event-driven architecture, server-side auth/RBAC, atomic transactions, refund policy, FIFO waitlist, and signed QR check-in).
- **What came back**: Pure zero-I/O domain core under `src/domain/`, native Node 22 SQLite persistence in `server/db.ts`, custom `scrypt` auth & RBAC in `server/auth.ts`, server-side WebSocket bridge for `gemini-4-live-translate` in `server/liveTranslate.ts`, and modular React UI (`Interpreter`, `Events`, `Tickets`, `Console`, `Lab`).
- **Review & changes**: Replaced SVG `dangerouslySetInnerHTML` QR rendering with `QRCode.toDataURL` image binding, confirmed integer-only money arithmetic across all tiers/bookings, and verified unit tests for overselling prevention, FIFO ordering, refund boundaries, stable merge sort, and HMAC forgery rejection.

## Entry 2 — Full-Stack Capstone PDF Audit & Hardening
- **What was asked**: Verify the full-stack implementation line by line against every technical requirement in the Course Capstone PDF (`Builds 1–9`, roles, scripts, security, CI, and concurrency tests).
- **What came back**: Found 7 concrete gaps — missing HTTP security headers, no API rate limiting, no `.github/workflows/ci.yml`, incomplete organizer lifecycle (no edit event / draft toggle / add ticket tier endpoints or UI), missing `scripts/demo.ts` and `scripts/benchmark-lookup.ts`, no automated SQLite integration tests for concurrency/exact-once refunds/FIFO waitlist expiry, and missing email/date validation checks.
- **Review & changes**: Added iframe-safe security headers (`nosniff`, `Referrer-Policy`, `Permissions-Policy`, `COOP`, without `X-Frame-Options: DENY`), sliding-window rate limiting returning `429` + `Retry-After`, GitHub Actions CI workflow running lint/tests/build, organizer `PATCH /api/organizer/events/:id` and `POST /api/organizer/events/:id/tiers` endpoints with inline Console UI controls and draft/publish selector, CLI demo & 100k lookup benchmark scripts, `PASSLINGO_DB_PATH` support for isolated `:memory:` SQLite integration tests (`server/capstone.test.ts`), and strict email/date validation.

