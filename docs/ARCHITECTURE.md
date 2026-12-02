# SnapSplit — Architecture

Beginner-friendly overview of how SnapSplit is put together.

## Big picture

```
Browser (React + Vite)
  ├─ pages/          screens you see
  ├─ components/     reusable UI pieces
  ├─ contexts/       shared state (auth user, current room)
  ├─ services/       the ONLY code that talks to the backend
  │     ├─ mock path  → src/mocks sample data (when VITE_USE_MOCK_DATA=true)
  │     └─ live path  → Supabase (built phase by phase)
  ▼
Supabase (one project)
  ├─ Postgres + RLS      authoritative data & security
  ├─ Auth                anonymous identities (no passwords)
  ├─ Storage             3 private buckets (receipts, room-qr, payment-proofs)
  ├─ Edge Functions      scan-receipt → calls Gemini (key stays server-side)
  └─ Realtime            planned enhancement (P1)
```

## Core rules (do not break these)

1. **AI only extracts — it never calculates money.** Gemini reads receipts;
   every sen of payable amount comes from our own deterministic calculator
   (`src/utils/splitCalculator.js`, Phase 5).
2. **The frontend is never the sole authority.** Previews are for UX only.
   Authoritative amounts are computed and written by database functions.
   **`lineTotalSen` is the authoritative per-item amount** (unit price is
   supporting info); allocations distribute confirmed line totals with exact
   rational arithmetic and largest-remainder sen distribution — full contract
   in DATA_CONTRACT.md, mandatory for Phase 5.
3. **The room code is an invitation identifier, not a credential.**
   Authorization = your anonymous auth identity + a row in `participants`.
   Codes are generated from cryptographically secure random bytes.
4. **All money is integer sen.** `RM 12.50` = `1250`. Never floats.
5. **Mock mode never activates implicitly.** Only `VITE_USE_MOCK_DATA=true`
   enables it, and it is always visibly labelled.
6. **Payments happen outside SnapSplit.** We show the leader's DuitNow QR,
   store proof images, and track the leader's manual verification. We never
   touch real money, and AI never verifies payments.

## Room lifecycle

```
WAITING → SELECTING → LOCKED → SETTLING → COMPLETED
```

- **WAITING** — room created, receipt not yet published
- **SELECTING** — receipt published, members claim items
- **LOCKED** — leader locked the bill; final amounts persisted; receipt,
  items and allocations become immutable
- **SETTLING** — members pay via DuitNow and submit proof; leader verifies
- **COMPLETED** — everything verified; records read-only

Only the leader can publish the receipt, lock the bill and verify payments.
State transitions are enforced server-side (not by disabled buttons).

## Payment lifecycle (implemented Phase 6B, migrations 00014/00015)

`UNPAID` (no payments row) → `PENDING_VERIFICATION` (member `submit_payment`
RPC with a proof already uploaded to the private payment-proofs bucket) →
`VERIFIED` (leader `verify_payment`) or `REJECTED` (leader `reject_payment`,
required reason; member reads the reason and resubmits a replacement proof).
`VERIFIED` is terminal. The room transitions LOCKED → SETTLING on first
submission, and → COMPLETED automatically (server-side, same transaction)
when every participant with positive persisted `final_payable_sen` has a
VERIFIED payment; zero-payable members never block completion. Leaders can
also complete explicitly via `complete_room` (covers the no-payments case).
A screenshot never proves funds received — the UI reminds the leader to
confirm the actual incoming transaction in their banking app before
verifying. Proof previews open in an in-app modal backed by short-lived
(300 s) signed URLs with an explicit retry for expired links; the Modal
component holds `onClose` in a ref so parent re-renders (per-keystroke state
changes) never re-run its focus lifecycle.

**Room chrome (Phase 7)**: `RoomTabs` renders the five room steps as an
icon+label grid that fits 320px; done/upcoming styling derives only from
room status and receipt availability — links are never disabled, and the
"not available yet" screens remain the tab content. `NextStepCard` provides
role-aware guidance in every waiting state. All Phase 7 changes are
presentation-only: routing, authorization, RPCs and financial logic are
untouched.

## Security boundaries

| Layer | What it enforces |
|---|---|
| RLS policies | membership-based read/write on every table |
| Locked-room guard triggers | financial rows of LOCKED/SETTLING/COMPLETED rooms are immutable even if a policy errs |
| Column grants | clients cannot write `role`, `final_*_sen`, room rows, allocation/payment updates |
| SECURITY DEFINER functions | room create/join + advisory-locked allocation mutations — `auth.uid()` checks, locked `search_path`, `authenticated`-only execution |
| Item portion model | exact, double-count-free sharing (see DATABASE.md) |
| Storage policies | room-scoped paths; proofs visible only to submitter + leader |
| Edge Function | the only Gemini caller; key in Supabase Secrets |

## Receipt scanning — Edge Function `scan-receipt` (Phase 4A)

```
Leader UI → uploadReceiptImage (storage 'receipts/<roomId>/<uuid>.<ext>')
          → aiService.extractReceipt(roomId, imagePath)
          → POST /functions/v1/scan-receipt  (Bearer = leader's JWT)
                ├─ JWT identifies the caller (never client claims)
                ├─ rooms read via caller's RLS: leader? state WAITING/SELECTING?
                ├─ quota check: consume_scan_quota() — DB-backed, 5 scans/hour
                ├─ download image from private bucket (leader's token)
                ├─ content-signature validation (JPEG/PNG/WebP, ≤5 MB)
                ├─ Gemini generateContent (GEMINI_API_KEY server-side only)
                ├─ response validated + reconciled deterministically
                └─ return { draft, calculatedTotalSen } for HUMAN review
```

Key rules:
- The draft is **never persisted** as a receipt; the leader reviews/edits it,
  and publishing happens through a controlled RPC in a later phase.
- AI never computes payable amounts — `reconcile()` is deterministic code.
- Unknown values stay `null`; zero means "receipt shows zero".
- Non-MYR receipts are rejected, never relabelled.
- Errors are sanitized; no provider details, tokens, or receipt contents in
  logs or responses.

## Authentication lifecycle (Phase 3C)

Visitors get an **anonymous** Supabase session — no registration:
1. On app load, an existing session is restored (refresh survival).
2. A new session is created lazily when the user first creates/joins a room
   (`ensureSession`); concurrent callers share one in-flight promise, so
   React StrictMode or double clicks can never create two identities.
3. Sessions persist in localStorage; `onAuthStateChange` keeps the UI in
   sync; the subscription is cleaned up on unmount.
Tokens are never rendered or logged. RLS — not the UI — remains the
authorization boundary; role checks in the interface are UX only.

See `DATABASE.md` for the full table/RLS/function reference and
`DATA_CONTRACT.md` for data shapes.
