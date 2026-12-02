# SnapSplit Backlog (post-MVP)

Deferred items from the hackathon-first MVP approach. Not blockers for the
deadline; revisit after submission.

## Production hardening
- Full SQL test suite execution (`supabase/tests/04_publication.sql`) with
  per-field R01 null tests and R09 fractional-sen tests.
- Storage API matrix S1–S7 with authenticated sessions (upload/read/delete
  permission matrix) — currently covered by RLS policies only.
- Per-user scan rate limiting via Edge Function rate limiter (currently
  5/hour/user + provisional 60/hour project-wide).
- Scan quota counters reset/cleanup job (expired windows accumulate rows).
- Room cleanup / data retention job for abandoned rooms.
- Stricter receipt-item reconciliation: qty × unitPrice vs lineTotal
  discrepancy currently warns but allows deliberate line discounts.
- Realtime synchronization (Supabase Realtime) replacing 4-second polling.
- HEIC conversion library evaluation (native decode only, no heic2any).
- Frontend E2E tests in a real browser (Playwright) beyond jsdom tests.
- Cross-browser testing (currently Chrome only).
- Accessibility audit (screen reader, keyboard-only navigation).
- Performance: bundle splitting (296 KB main chunk), lazy route loading.

## Product polish
- ~~Item claiming UI (Phase 5) — allocations, portions, sharing controls~~
  **RESOLVED in Phase 5A** (owner-verified 12/12).
- Bill locking and DuitNow payment settlement (Phase 5).
- Payment proof upload and leader verification UI.
- Receipt editing after publication (currently immutable once published).
- Multiple receipts per room.
- Historical receipt archive.
- Dark mode, multilingual (BM/EN) interface.


## Phase 6A mandatory first task (deferred from Phase 5B)
- "Proceed to payment" button on the locked summary does not navigate to the
  Payment page (currently shows a Phase 6 alert placeholder). Fix the
  navigation to the existing `/room/:code/payment` route.
