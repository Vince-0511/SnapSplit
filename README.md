# SnapSplit

**Snap it. Split it. Settle it.**

SnapSplit is an AI-powered collaborative bill-splitting app for university
students who dine together. One person snaps the receipt, AI reads the items,
everyone claims what they ate, and the group settles up via the payer's
DuitNow QR — with payment-proof verification built in.

**Live (production):** https://snap-split-my.vercel.app

SnapSplit never processes, holds or transfers money — payment happens
externally through the participants' own banking or e-wallet apps; the app
tracks and verifies.

## Current status (hackathon MVP — accepted)

All core functionality is deployed and owner-accepted:

- Anonymous authentication, room creation and invite links.
- AI receipt scanning (Gemini via Supabase Edge Function) with editing,
  reconciliation and publication; manual entry fallback with automatic
  calculations — line totals from quantity × unit price, auto subtotal,
  expected grand total, and explicit override/restore controls — plus
  automatic derivation of missing unit prices from quantity and line total
  when a receipt has no unit price column (exact integer-sen division only;
  AI-extracted and manually entered values are never auto-overwritten), plus
  leader-controlled tax and service charge percentage sliders, presets and
  precise inputs (with manual override and auto/restore modes), and
  intelligent promotion classification — item-level discounts fold into
  authoritative discounted line totals, bill-level discounts into the
  discount field, ambiguous negative adjustments always require leader
  resolution before publication, and every visible promotion is captured in
  a structured promotions array that survives AI association variability
  (leader review is always required for uncertain promotions). Accepted on
  production (10/10).
- Unified calculation controls across AI-scanned and manually entered
  receipts: reconciling AI line totals load in automatic mode while
  discounted or mismatched line totals stay in override mode; switching a
  discounted line back to automatic requires explicit confirmation;
  explicit "Calculate unit price" action (exact integer-sen division,
  derived values labelled, original prices never overwritten); AI-extracted
  subtotal and printed total preserved as the reconciliation reference;
  extracted tax/service amounts display their inferred effective
  percentages labelled approximate and only switch to percentage-based
  calculation on explicit leader confirmation; unknown amounts remain
  unknown; every edit invalidates confirmation.
- Individual, quantity and shared item allocations with live sync, and
  proportional pre-lock estimates based on each participant's currently
  claimed share of the full receipt.
- Per-participant confirmation, authoritative bill locking with exact
  integer-sen financial allocation (per-component adjustment distribution).
- DuitNow QR upload, member payment view, payment-proof submission with
  private signed-URL access.
- Leader verification (verify/reject with reason), automatic room completion.
- Settlement summary and privacy controls (private buckets, payer/leader-only
  proof access, short-lived signed URLs).

Acceptance record: Phase 7C UI acceptance 29/29, Phase 8E production
acceptance 33/33 (see `docs/TESTING.md`).

## Stack

React 19 + Vite + Tailwind CSS v4 + React Router v7 · Supabase (Postgres,
anonymous auth, storage, RPCs, Edge Functions) · Google Gemini (receipt
extraction) · deployed on Vercel.

## Repository layout

- `src/` — application (pages, components, services, contexts, utils)
- `supabase/migrations/` — database migrations 00001–00015 (applied to
  production)
- `supabase/functions/scan-receipt/` — receipt-scanning Edge Function
- `docs/` — architecture, data contract, testing results, backlog
- `tests/` — 345 automated tests (35 files, all passing)

## Development

```bash
npm ci
npm run dev        # local dev server (mock or live via .env.local)
npm run test       # 345 tests
npm run lint
npm run build      # production build → dist/
```

Environment variables for live mode: `VITE_SUPABASE_URL`,
`VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_USE_MOCK_DATA=false`. See
`docs/DEVELOPMENT.md` (including Vercel deployment setup) and
`.env.example`. Never place service-role keys or AI provider keys in
frontend configuration — the Gemini key lives in Supabase Secrets only.
