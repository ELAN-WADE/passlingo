# Passlingo Capstone Milestones

This project implements the full **Event Ticketing and Booking Course Capstone** integrated with a real-time **Two-Way Travel Interpreter**.

| Build | Deliverable | Implemented In |
| --- | --- | --- |
| 1 | Domain core: errors, IDs, whole-cent money, FIFO linked-list waitlist, Map lookup | `src/domain/errors.ts`, `ids.ts`, `money.ts`, `waitlistQueue.ts`, `inventory.ts` |
| 2 | Search, category filter, custom stable merge sort, automated `node:test` suite | `src/domain/sort.ts`, `src/domain/domain.test.ts` |
| 3 | Layered architecture, booking lifecycle state machine, `/api/health` | `src/domain/stateMachine.ts`, `src/domain/eventBus.ts`, `server.ts` |
| 4 | REST API for events, holds, mock payment, cancellation, waitlist | `server.ts` |
| 5 | SQLite persistence (`node:sqlite`) and atomic overselling prevention | `server/db.ts` (`BEGIN IMMEDIATE` + conditional `UPDATE`) |
| 6 | Accessible React UI, live search/sort, countdown checkout, live interpreter | `src/components/*` |
| 7 | Auth (`scrypt`), HMAC bearer sessions, strict RBAC (`organizer`, `attendee`, `staff`) | `server/auth.ts`, `src/components/AuthModal.tsx` |
| 8 | Time-based refund policy, idempotent seat release, FIFO offer expiry worker | `src/domain/refundPolicy.ts`, `server/db.ts` |
| 9 | HMAC-SHA256 signed QR tickets, duplicate & forgery rejection, live lab verification | `src/domain/qrSigning.ts`, `src/components/ConsoleView.tsx`, `src/components/LabView.tsx` |
