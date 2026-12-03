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

## Phase 5B correction follow-ups
- `lock_bill` return payload still carries a legacy `adjustTotalSen` field
  (null under the per-component model). Persisted amounts and the UI are
  unaffected — left unchanged per owner instruction (2026-12-01); drop or
  repopulate in a future cleanup. See docs/phase5b-lock-bill-fix.md.
- ~~Phase 6A: QR upload 403 (frontend bypassed update_room_qr RPC)~~
  **RESOLVED** — PaymentPage now calls the leader-only update_room_qr RPC
  (00012); live sandbox verification passed all authorization checks.
- ~~Phase 5B: lock_bill lump-sum adjustment distribution~~ **RESOLVED** —
  per-component independent allocation shipped as forward migration 00013
  (committed 00011 preserved); owner-exact regression 4835 = 2732 + 2103
  locked in by tests/adjustmentAllocation.test.js.
- Full clean database migration replay (00001→00013) on a fresh instance —
  deferred until Docker is available in the environment; structural
  equivalence (applied source ≡ migration body) verified instead.
- ~~Phase 6B: payment proofs, verification, settlement~~ **ACCEPTED**
  (owner 10/10 workflow + 6/6 focus; automated 212/212). Proof-view fix
  (stale closure) and Modal focus fix (unstable onClose) documented in
  docs/TESTING.md §26/§27/§28.
- Clean 00001→00015 migration replay on a fresh instance + reconcile the
  sandbox migration history table (00013–00015 applied via direct SQL are
  live but absent from supabase_migrations) — deployment preparation task;
  requires Docker or `supabase migration repair`.
- ~~Phase 7: UI/UX audit + polish~~ **ACCEPTED** (7A audit → 7B implementation →
  7C owner acceptance 29/29; final financial integration RM 64.60 = 30.15 +
  34.45, auto-COMPLETED, All settled). RoomTabs + NextStepCard shipped;
  warning-wall compaction; responsive at 320–1440. See docs/TESTING.md §29.

## Phase 8 deployment preparation (planned — do not execute without approval)
- Validate clean 00001→00015 migration replay on a fresh instance.
- Reconcile sandbox migration history table for 00013–00015 (applied via
  direct SQL; live but absent from supabase_migrations — use
  `supabase migration repair` or a fresh replay).
- Verify production database configuration (project ref, secrets, storage
  buckets, Edge Function deployment).
- Prepare secure production environment variables and Edge Function secrets
  (GEMINI_API_KEY etc. — owner-managed, never in repo).
- Prepare Vercel deployment (env vars VITE_SUPABASE_URL/PUBLISHABLE_KEY,
  VITE_USE_MOCK_DATA=false, SPA rewrites for /room/:code routes).

## Phase 8 deployment progress
- ~~8A: deployment readiness audit~~ DONE (audit doc in conversation record).
- ~~8B: production migrations + smoke~~ DONE — 15/15 migrations, 19/19 smoke,
  full migration history on production. Fixtures retained for authorized
  cleanup (see docs/TESTING.md §30).
- ~~8C: production Edge Function + secrets + CORS~~ DONE — scan-receipt live,
  fresh Gemini key working, CORS allowlist shipped (ALLOWED_ORIGINS secret).
- ~~8D: Vercel deployment~~ DONE — https://snap-split-my.vercel.app live;
  ALLOWED_ORIGINS configured; owner browser smoke 7/7 incl. live AI scan.
- ~~8E: production end-to-end acceptance~~ DONE — owner acceptance 33/33
  (docs/TESTING.md §32). **Phase 8 complete; MVP deployed and accepted.**
  Payment testing used synthetic QR codes and proofs, not actual financial
  transfers.
- Owner before public launch: review Gemini data-handling/pricing terms
  (free-tier terms not assumed suitable for private receipts); retain synthetic
  fixtures until cleanup authorized.

## Product enhancement requests
- ~~Manual receipt entry auto-calculation~~ **COMPLETE** — implemented,
  accepted (14/14 local), production regression passed (10/10);
  docs/TESTING.md §33.
- ~~Missing unit price auto-derivation~~ **COMPLETE** — implemented,
  accepted (8/8 after two root-caused fix rounds), real-world 16-item
  receipt published with RM 0.00 discrepancy, production regression
  8/8 (docs/TESTING.md §34–35). **Phase 9 feature freeze at `8d5ca91`.**
- Production data cleanup: synthetic fixtures retained on production
  (inventory in docs/TESTING.md §30) pending separately authorized deletion.
- ~~8D: Vercel deployment~~ DONE — site live at
  https://snap-split-my.vercel.app; owner browser smoke tests 7/7 including
  live AI scan (docs/TESTING.md §31). ALLOWED_ORIGINS configured.
- DNS stability on the production project: unresolved diagnostic observation
  (intermittent NXDOMAIN seen during 8D.3 despite ACTIVE_HEALTHY status);
  escalate to Supabase support if intermittent connection errors appear in
  production.
- 8E: production end-to-end acceptance testing (owner checklist prepared).

## Phase 9B — beta testing (December 3–5, 2026)
- ~~9B.1: beta testing preparation~~ **COMPLETE** — plan, team
  responsibilities and results template prepared
  (docs/BETA_TESTING.md, docs/TEAM_TASKS.md, docs/BETA_RESULTS.md).
- ~~9B.2.5: pre-publication security audit~~ **COMPLETE — SAFE TO MAKE
  PUBLIC** (Gitleaks 8.30.1 history + working-tree scans clean;
  docs/TESTING.md §38; docs/PRIVACY_REVIEW.md). Local review artifacts
  gitignored.
- ~~9B.2: Privacy and Data-Handling Review~~ **COMPLETE — APPROVED FOR
  RESTRICTED CONTROLLED BETA TESTING.** Gemini tier confirmed **FREE**
  (owner, December 2, 2026); findings in `docs/PRIVACY_REVIEW.md`; participant
  notice in `docs/PRIVACY_NOTICE.md`. Free-tier restriction retained: AI
  scanning limited to synthetic/sanitized receipts; unrestricted real-receipt
  scanning is an outstanding post-hackathon item requiring informed consent
  and a re-review of the live terms.
- ~~9B.3 targeted fixes~~ **COMPLETE** — BUG-001 partial-claim estimates
  fixed, UX-001 leader tax/SC rate controls added, BUG-002/003
  owner-review corrections, production regression 12/12 (§37).
- ~~BUG-004: intelligent receipt discount classification~~ **COMPLETE —
  owner sandbox acceptance 12/12, production acceptance 10/10 (structured
  promotion contract); Edge Function v6 deployed** — three-layer discount
  classification plus the structured promotion extraction contract
  (`promotions` array; Gemini association nondeterminism handled via
  structured capture), leader resolution workflow, publication gating.
  docs/TESTING.md §39–40.
- ~~UX-002: unify manual and AI receipt calculation controls~~ **COMPLETE —
  owner local acceptance 21/21** (frontend only; no DB/RPC/Edge
  Function/AI prompt changes). Shared receipt editor for both sources:
  automatic and manual line-total modes (reconciling AI lines load
  automatic; discounted/mismatched lines stay override); discount
  overwrite confirmation; exact unit-price derivation with derived
  labelling; extracted subtotal/printed total preservation; approximate
  effective rates with explicit activation of percentage-based
  calculation; unknown-value preservation; confirmation invalidation and
  publication safeguards retained. docs/TESTING.md §42. **Production
  acceptance pending.**
