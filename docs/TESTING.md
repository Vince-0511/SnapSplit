# SnapSplit — Database Testing Results (validated on sandbox)

**Executed:** Phase 3B, against the disposable sandbox project
(`pwfbibzkmsjpgylrpmuu`) only. The protected main project was never touched.
**Migrations applied:** 00001–00004 (base) + 00005–00008 (forward fixes found
during validation). The sandbox and its integration room are **retained for
Phase 3C**.

## 1. Database assertions (executed, real DB)

`supabase/tests/01_schema_constraints.sql` — **15 PASS, 0 FAIL**
(T01–T12 incl. variants T05b, T05c, T07b).
`supabase/tests/02_rls_and_rpc.sql` — **27 PASS, 0 FAIL, 4 SKIPPED**
(S01–S14 incl. sub-assertions S05a–g, S06a/b, S07a/b, S08a/b, S10x/d, S12a/b;
S15–S18 storage rows SKIPPED in-suite and executed as REST tests instead — §5).

Both suites run in a single transaction and roll back — fixture cleanup
verified (no residual rows after each run).

## 2. Real anonymous-auth integration checks (executed, REST + live sessions)

Four separate anonymous sessions (synthetic data, tokens destroyed after):

| Check | Result |
|---|---|
| A creates room via `create_room` RPC | PASS |
| B joins via invitation code (`existing=false`) | PASS |
| B re-joins → `existing=true`, no duplicate | PASS |
| A and B both read the same room | PASS |
| Non-member C sees room `[]` and participants `[]` | PASS |
| Unauthenticated REST → 42501 permission denied | PASS |
| Member direct room mutation (PATCH) → permission denied | PASS |
| Member `claim_item` → correct room-state rejection | PASS |
| Non-member `claim_item` → "not a participant" | PASS |
| Unauthenticated RPC → "permission denied for function" | PASS |

## 3. Concurrency (executed)

- **Simultaneous claim of the last unit:** two parallel HTTP requests
  (`curl … & curl … & wait`) — exactly one succeeded (HTTP 204), the other
  failed with "Not enough units left: 0 available"; post-state
  `PORTIONED_UNITS=1, ALLOCATIONS=1`. Genuine simultaneous execution.
- **Stale revision rejection:** sequential test (confirm → claim → re-confirm
  old revision) — PASS (S12b).
- **NOT executed:** concurrent duplicate `join_room` from two sessions at the
  same instant. Note: the sequential duplicate-join recovery check (S06) and
  the unique constraint cover the logic, but this does NOT constitute
  independent proof of concurrent join serialization. Deferred to Phase 3C.
- **Deferred:** all `lock_bill`-dependent tests (publish → claim → confirm →
  lock → settle → verify). The financial RPCs are not implemented (Phase 5).

## 4. Storage authorization checks (executed, REST, synthetic PNG)

| Check | Result |
|---|---|
| Unauthenticated upload → 400 | PASS |
| Non-member upload / read → 400 | PASS |
| Leader receipt upload → 200 | PASS |
| Member receipt upload → 400 | PASS |
| Member read of room receipt → 200 | PASS |
| Malformed UUID path → 400, no leak | PASS |
| Member own-proof upload during SETTLING → 200 | PASS |
| Payer reads own proof → 200 | PASS |
| Leader reads payer's proof → 200 | PASS |
| Fellow member reads payer's proof → 400 | PASS |
| Non-member reads proof → 400 | PASS |
| Upload into another participant's folder → 400 | PASS |
| Leader spoofing a member's proof upload → 400 | PASS |
| Receipt replace/delete while LOCKED → 400 | PASS |
| QR: leader upload 200, member read 200, outsider 400 | PASS |

Synthetic storage objects and all temporary session credentials were deleted
after testing.

## 5. Runtime defects found during validation (forward migrations)

| # | Defect | Fix | Regression coverage |
|---|---|---|---|
| 1 | anon SELECT allowed (hosted default privileges) | `00005` | S01 |
| 2 | `create_room` format-string `%` crash | `00006` | S09 |
| 3 | `payment_proofs_insert` policy aliased `rooms` as `r` and read `r.name` (display name) instead of `storage.objects.name` — **no member could ever upload a proof** | `00007` | SC1–SC7 |
| 4 | `snaptrap_is_locked` callable by any authenticated user for any room id — leaked one bit of private state | `00008` | SC8/SC8b |

Deletion safety (executed): member deletion blocked on LOCKED rooms;
leader-participant deletion leaves the room and its receipts intact
(leader link cleared). PASS.

## 6. Migration integrity

`00003` remains byte-identical to the content originally applied (a
post-apply edit was reverted before commit). The applied sequence is now
00001–00008; sandbox history verified via
`supabase_migrations.schema_migrations`.

## 7. Structure verification (executed)

7 tables, 2 enums, 11 FKs, 4 unique constraints, 39 triggers, RLS enabled on
all 7 tables, zero client mutation privileges, 7 RPCs with correct
signatures, 3 private buckets — all verified by live SQL queries (see Phase
3B report).

## Retained for Phase 3C

The sandbox project and its integration room (code `LNMWQP`, SELECTING,
published receipt, three participants) are kept for live frontend
integration. The frontend `.env.local` currently points at the sandbox and
must be switched to the main project before production deployment.


## 8. Phase 3C — live frontend integration (executed)

Environment: `.env.local` switched to `VITE_USE_MOCK_DATA=false` against the
sandbox. Browser scenarios executed with the in-app browser (two tabs):

| Scenario | Result |
|---|---|
| A: Alice creates room via UI → navigates to real lobby (`WST6C9`), participant row persisted | PASS |
| B: Carol joins via invitation link → lobby shows her | PASS |
| C: Both tabs show the same DB-backed room + participants (via 4 s polling) | PASS |
| D: Refresh retains room view and membership | PASS |
| E: Re-join recovers existing seat, no duplicate row (DB-verified) | PASS |
| F: Invite link pre-fills code, exposes NO room info before joining | PASS |
| G: Member sees no leader receipt controls (deferred notice instead); leader does | PASS |
| H: Invalid code → generic "Room not found" | PASS |

**Session persistence:** anonymous sessions survive page reload
(supabase-js localStorage persistence); each join creates exactly one auth
user (DB-verified: 3 distinct users for Alice/Carol/Dave).

**Testing-environment caveat (honest disclosure):** the two in-app browser
tabs partially share the browser profile's session storage, so the "you"
badge in the second screenshot reflected the shared session. Independent
sessions were verified at the database level (distinct `auth_user_id`s) and
via separate REST sessions in Phase 3B. **No real cross-device testing was
performed** — that remains for user-acceptance testing.

**One observed anomaly:** Dave's first join navigated to the lobby but the
participant row appeared only after his second join attempt (rejoin path).
Not reproduced since; flagged for observation during user testing. Possible
cause: transient sign-in/RPC race in the fresh tab.

**Unit tests:** 19/19 pass (mock mode) — session lifecycle, create/join
flows, alphabet filter, mock/live separation, room state, current-user
indicator.


## 9. Owner manual acceptance — Phase 3C (12/12 PASS)

**Performed by the project owner** (not AI-executed) using Chrome normal and
Incognito windows with independent authentication sessions:

| # | Test | Result (owner) |
|---|---|---|
| 1 | Create a room as Alice | PASS |
| 2 | Copy the invitation link | PASS |
| 3 | Open the link in Incognito | PASS |
| 4 | Join as Bob on the FIRST attempt | PASS |
| 5 | Alice sees Bob within ~5 s (polling) | PASS |
| 6 | Bob sees Alice and himself | PASS |
| 7 | Correct current-user indicators in both windows | PASS |
| 8 | Leader-only receipt controls | PASS |
| 9 | Session + membership persistence after refresh | PASS |
| 10 | Rejoin without duplicate membership | PASS |
| 11 | Invalid room code error handling | PASS |
| 12 | No mock financial data in live mode | PASS |

The owner's independent-window test (test 4: first-attempt join) supersedes
the AI-executed shared-storage tab observation in §8 — independent browser
profiles are the authoritative environment.

## 10. Stabilization pass (post-acceptance)

**Corrections applied:**
- `joinRoom` now verifies — before reporting success — that a first-time
  join's participant row is readable via RLS (retry loop, honest failure).
- `createRoom` applies the same verify-before-navigate contract for the
  leader's membership row.
- New controlled-response test suite `tests/liveServices.test.js` (11 tests):
  RPC failure mapping, verify-before-navigate success/failure paths,
  existing-member fast path, missing auth user, missing-membership errors,
  and the RoomContext polling contract (monotonic sequence, in-flight guard,
  visibility pause).

**First-attempt join anomaly — status: NOT definitively resolved.**
Evidence:
- REST sequence proof: signup → `join_room` → immediate readback works with
  zero delay (server-side persistence is instant).
- Owner's independent-window test: first-attempt join PASSED (12/12).
- AI shared-storage tabs: reproduced navigation-without-persistence twice
  under a shared browser profile — identified as a test-environment artifact
  (nickname≠identity under a shared session), not reproduced in independent
  sessions.
The verify-before-navigate guard ensures that even if the anomaly recurs, the
UI now fails loudly instead of landing on an empty lobby. Remaining risk is
documented for observation during user testing.

**Test totals: 30 automated unit tests (5 files), all PASS; owner manual
acceptance 12/12 PASS.**


## 11. Database safety incident record (full disclosure)

**Date:** 2026-12-01, during Phase 3C stabilization cleanup.
**Environment:** SnapSplit Sandbox (`pwfbibzkmsjpgylrpmuu`) only.

**Cause:** an AI-executed cleanup script contained a defective predicate —
`delete from auth.users where ... or true` — which matched every row.
The `or true` was an editing mistake in the final clause of the statement.

**Scope:** sandbox **synthetic test data only**.

**Impact:**
- ALL authentication users in the sandbox were deleted (≈17 anonymous test
  identities), which cascaded to all `participants` rows (6, including the
  Alice/Carol/Dave integration fixture).
- 6 rooms were removed (including the integration room `WST6C9`); 1 orphaned
  receipt row remained until the rebuild.

**Not affected:** the protected main project (`idzeyakohljkardjyzwx`) — no
operation targeted it; all commands were verified against the sandbox ref
first. No real user data ever existed on the sandbox (synthetic only).

**Recovery performed:**
- The Phase 3C integration fixture was rebuilt from scratch on the sandbox:
  room `INTGR1` ("Integration Dinner", SELECTING), published receipt, three
  seeded participants (Alice/LEADER, Bob, Carol) with fresh seeded auth users.
- The sandbox remains fully functional for future integration testing.

**Preventive measures (now mandatory — see docs/AI_INSTRUCTIONS.md):**
- Never write cleanup with unrestricted predicates; every DELETE must use
  explicit fixture identifiers, pre-verified with a read-only SELECT that
  reports affected rows before execution.
- Never delete authentication users as routine test cleanup.
- Destructive operations require explicit owner approval even on disposable
  environments.
- Abort if affected row counts exceed the declared expectation.


## 12. Remaining limitations (authoritative list)

1. **First-attempt joining anomaly** — observed only in AI-run shared-storage
   browser tabs; **not reproduced in independent browser sessions** (the
   owner's Chrome/Incognito first-attempt join passed). Root cause is
   therefore unconfirmed; treat as an open observation.
2. **Verify-before-navigate mitigates** the anomaly: any recurrence now
   fails loudly with a clear message instead of landing on an empty lobby.
3. **The owner's 12/12 manual acceptance** (independent sessions) is the
   authoritative live-integration evidence.
4. **Polling contract assertion is not a full behavioural test** —
   `tests/liveServices.test.js` checks the guard code exists (sequence,
   in-flight flag, visibility pause); runtime polling/stale-response
   behaviour is verified only through integration observation.
5. **Concurrent-join testing remains deferred** (two independent sessions
   issuing simultaneous joins — procedure documented, not yet executed).
6. **Financial functionality remains deferred** (publish receipt, lock bill,
   payments, verification — Phase 5 contracts in migration 00003).
7. **No real cross-device testing has occurred** — owner used two browser
   profiles on one machine; phone/desktop cross-device testing is pending.

## 13. Phase 4A — Edge Function validation tests (executed)

`tests/scanReceiptValidation.test.js` — **25 PASS, 0 FAIL**. The Edge
Function's pure-logic module is esbuild-transpiled at test time, so the exact
shipping code is exercised:

- Image content-signature validation (JPEG/PNG/WebP accepted; GIF, empty,
  oversized, non-WebP RIFF rejected).
- Request/path validation incl. cross-room paths, traversal, URLs, malformed
  uuids (all rejected).
- Controlled Gemini responses: valid extraction; null-keeps-unknown; SGD
  rejected (never relabelled); fractional quantity → null + warning; negative
  amounts rejected; signed rounding accepted; unsafe integers rejected; empty
  item list warned; unusable lines dropped.
- Deterministic reconciliation: exact totals; printed-vs-calculated mismatch
  warns without adjusting; item-sum vs subtotal mismatch; discounts
  subtracted; signed rounding; unknown-amount manual-entry warnings;
  quantity×unit-price line-level discrepancy warnings.

**Deferred / not executed:** deployed-function integration tests (Deno and
Docker are unavailable locally — `supabase functions serve` cannot run), and
real Gemini calls (credentials intentionally never present in tests).
Rate-limit migration 00009 is **prepared but not applied** — owner approval
required before `supabase db push`.


## 14. Phase 4A security review — test coverage accuracy

**What the 25 automated tests actually cover** (pure-logic module only):
image content signatures, request/path validation, Gemini response
validation, deterministic reconciliation. Nothing at runtime.

**What is NOT tested and requires sandbox deployment:**
- Handler behavior end-to-end (`index.ts`): JWT verification, leader check,
  room-state check, quota consumption, storage download, CORS/method/size
  bounds — all code-reviewed only, not executed.
- Provider client (`gemini.ts`): real request/response cycle, timeout,
  rate-limit, truncation — code-reviewed with controlled parsing tests, but
  no live provider call has been made.
- Rate limiter (`consume_scan_quota`): concurrency semantics (row-lock
  serialization), window reset — implemented but not executed.

**Planned sandbox integration tests (post-deployment, owner approval):**
1. Unauthenticated POST → 401
2. Non-leader member POST → 403
3. Leader of another room POST → 403
4. Room in LOCKED state → 403/400
5. Cross-room imagePath → 400 (does not belong)
6. GIF/text file → 400 unsupported format
7. 6 MB file → 400 too large
8. Valid leader + synthetic receipt → 200 with draft (real Gemini call)
9. Sixth scan within an hour → 429 (per-user limit)
10. Simulated concurrent scans (two parallel POSTs) → quota stays consistent
11. Gemini outage simulation (invalid key) → sanitized 502/503

**Execution prerequisite:** Deno/Docker unavailable locally — these require
deploying to the sandbox first.

## 14b. Phase 4A rev 2 (C01–C12) — test coverage update

**Pure-logic tests (executed): 37** — `scanReceiptValidation.test.js`
covering chunked base64 round-trips (incl. near-5 MB), strict image
signatures/structural checks, strict canonical path contract (extensions,
traversal, encodings, query/fragment rejection), Bearer header format,
positive-quantity validator (zero/over-max rejected), independent field
preservation with field-specific warnings, non-MYR rejection, dropped-line
counting, signed rounding, negative-total handling (never formatted/compared
as RM), per-field missing-value warnings, safe-integer bounds.

**Controlled provider tests (executed): 10** — `scanReceiptGemini.test.js`
runs the shipping `callGemini` with an injectable fetch: success round-trip
(key via header only), timeout during initial fetch, timeout during body
consumption (abort-aware stream mock), 429/5xx mapping, prompt-block and
truncation detection, malformed/non-JSON bodies, invalid model output
rejection, 1 MB response-size bound, fast timer cleanup.

**Controlled handler tests: NOT executed** — `index.ts` requires Deno
globals; its logic is code-reviewed only. Deployed integration tests remain
pending (see the 11-scenario plan above).

**SQL tests (prepared, not executed):** rate limiter + per-room scan lease
(`00009`) — atomic lease acquisition/expiry/token-scoped release verified by
review only.


## 15. Phase 4A.5 — sandbox database runtime validation (EXECUTED)

**Executed 2026-12-01 against the sandbox** (`pwfbibzkmsjpgylrpmuu`), verified
before every remote operation. The protected main project was untouched.

### Migration application (actual)
Dry run confirmed exactly one pending migration (`00009`), then applied:
`Applying migration 00009_scan_rate_limits.sql... Finished supabase db push.`
Migration history now 00001–00009. Post-apply verification (live queries):
- 3 tables (`scan_rate_limits`, `scan_quota_project`, `scan_lease`) — **RLS enabled on all three**
- 3 functions (`consume_scan_quota`, `acquire_scan_lease`, `release_scan_lease`) exist
- `acquire_scan_lease` EXECUTE granted to **service_role** (+ postgres admin) only
- **Zero** anon/authenticated table privileges on all three tables

### SQL suite `03_lease_and_quota.sql` (executed, transaction-rolled-back)
| Test | Result |
|---|---|
| B01-1 First lease acquisition | PASS |
| B01-2 Second acquisition rejected (active lease) | PASS |
| B01-3 Wrong token cannot release (lease retained) | PASS |
| B01-4 Correct token releases | PASS |
| B01-5 Reacquisition after release | PASS |
| B01-6 Expired lease takeover | PASS |
| B01-7 Contention — exactly 1 winner | PASS |
| B01-8 Quota window — 5 consumed, 6th rejected | PASS |
Rollback verified: 0 rate-limit rows, 0 lease rows, 0 fixture users remained
(no permanent quota exhaustion).

### Genuine concurrency (two independent CLI processes/connections)
| Test | Result |
|---|---|
| Simultaneous lease acquisition, same room | **PASS — connection A won (token d8e4222a), connection B raised `Scan in progress`** |
| 8 parallel quota consumptions, one user window | **PASS — exactly 5 succeeded, 3 rejected**; DB state confirmed `user=5 project=5` |
| Independent rooms acquire their own leases | **PASS** (room 2 acquired while room 1's lease held) |

### Test data remaining
None. The two concurrency fixture rooms (`CCT00D`, `CCT01E`) and fixture user
were removed by explicit id after a read-only pre-check confirmed the exact
scope (2 rooms). The Phase 3C integration room (`INTGR1`) was untouched.

### Defects found during runtime validation
None — the B01-corrected atomic acquisition behaved exactly as specified
under genuine concurrent connections.

### Remaining limitations
- Edge Function (`scan-receipt`) runtime testing still pending (secrets +
  deployment, next phase).
- The 60/hour project quota remains provisional until the real Gemini quota
  is verified.
- True simultaneous-race timing depends on connection scheduling; the
  two-process test demonstrated winner-uniqueness but cannot force an exact
  nanosecond-level tie.


## 16. Phase 4A.6 — Edge Function deployment & smoke tests (EXECUTED)

**Executed 2026-12-01 against the sandbox** (`pwfbibzkmsjpgylrpmuu`, verified
before every operation). Protected main project untouched.

### Deployment (actual)
- Secrets configured by the **owner** via the secure hidden-input/env-file
  procedure (names verified via `supabase secrets list`: `GEMINI_API_KEY`,
  `GEMINI_MODEL` — values never displayed).
- `supabase functions deploy scan-receipt --yes` → deployed to the sandbox
  (4 files uploaded). JWT gateway verification remains enabled.

### Runtime defect found & fixed during smoke testing
`callerClient.auth.getUser()` (esm.sh supabase-js in Deno) failed for all
valid tokens → every request returned 401. Fixed by verifying the JWT via
the Auth server directly (`GET /auth/v1/user` with the caller's token) —
same verification semantics, no SDK session machinery. Redeployed; all
subsequent authorization tests passed. (A second fixture defect — the smoke
room's `leader_id` was never linked — was also found and corrected.)

### Smoke test results
| # | Test | Result |
|---|---|---|
| 1 | OPTIONS preflight (localhost origin) | PASS — 204 |
| 2 | GET rejected | PASS — 405 |
| 3 | Missing auth | PASS — 401 "Please sign in before scanning." |
| 4 | Invalid JWT | PASS — 401 (gateway `INVALID_JWT_FORMAT`) |
| 5 | Non-member | PASS — 403 BAD_ROOM (RLS hides the room; correct anti-enumeration) |
| 6 | Ordinary member | PASS — 403 "Only the room leader can scan the receipt." |
| 7 | Cross-room image path (leader) | PASS — 400 "Image does not belong to this room." |
| 8 | Nonexistent image (leader) | PASS — 400 "Invalid receipt image." |
| 9 | Valid leader + synthetic receipt | PASS — 200 (two runs, below) |

### T9 scan evidence (real Gemini call, synthetic receipt image)
Run 1 (patterned-bars PNG — unreadable by design): HTTP 200 in ~3.9 s;
all monetary fields `null`; explicit manual-entry warnings; `calculatedTotalSen: null`.
Run 2 (rendered text receipt): HTTP 200; extraction vs the actual image:

| Field | Extracted | Printed | Match |
|---|---|---|---|
| merchantName | SYNTHETIC TEST KEDAI | SYNTHETIC TEST KEDAI | ✅ |
| Chicken Chop ×1 | 1800 sen | RM 18.00 | ✅ |
| Carbonara ×1 | 2200 sen | RM 22.00 | ✅ |
| Nasi Lemak Ayam ×1 | 1200 sen | RM 12.00 | ✅ |
| Teh O Ais ×4 | 100 sen/unit | RM 4.00 | ⚠️ unit price vs line-total ambiguity |
| subtotalSen | 9400 | RM 94.00 | ✅ |
| taxSen | 0 | RM 0.00 | ✅ |
| serviceChargeSen | 940 | RM 9.40 | ✅ |
| discountSen / rounding | 0 / 0 | 0.00 / 0.00 | ✅ |
| totalSen | 10340 | RM 103.40 | ✅ |
| calculatedTotalSen | 10340 | — | reconciliation: exact match, no warnings |
| cash/change | **not extracted** | RM 110.00/6.60 | ✅ correctly excluded |

Honest observations: (1) `Teh O Ais 4 4.00` was interpreted as unit price
100 sen — the printed line is genuinely ambiguous (RM 4.00 could be unit or
line total); the model returned `lineTotalSen: null` + per-item warnings,
which is the designed manual-review behaviour, not a validation failure.
(2) Cash/change correctly excluded from items per the prompt contract.

### Quota & lease behaviour (live-verified)
- Invalid requests (tests 1–8) consumed **no quota** (quota is consumed only
  immediately before the Gemini call).
- Leader quota counter: 2 scans after two real scans (5/hour limit intact).
- Project counter: 7 (5 committed from the Phase 4A.5 concurrency test + 2
  real scans) — fixed-window reset applies hourly.
- `scan_lease` = 0 rows after every scan — guaranteed finally-release works,
  including on the failed-image paths.

### Test data remaining
- Two synthetic receipt PNGs remain in the private `receipts` bucket (their
  room was deleted post-test, so no identity can access them). Row/blob
  deletion of storage objects requires owner-authorized cleanup — flagged,
  not self-executed (AI_INSTRUCTIONS rules 3–5).
- Smoke auth users (3 anonymous identities) were removed by explicit id.
- Integration room `INTGR1` untouched.

### Remaining limitations
- Provider schema compatibility confirmed only for this model/response shape
  on one synthetic receipt class; broader receipt layouts need field testing.
- 60/hour project quota still provisional.
- Payment-proof images are never sent to Gemini (contract enforced).
- Gemini provider data-handling terms still require owner verification
  before real-user receipt processing.


## 17. Phase 4A.7 — final verification & authorized cleanup (EXECUTED)

### Authentication verification (review + runtime re-test)
- **Implementation:** `GET /auth/v1/user` with the caller's `Bearer` token
  and the anon API key; identity taken **exclusively** from the verified
  response body (`id`). **Bounded 10 s timeout added** (AbortController +
  finally cleanup) — a stalled Auth server fails closed as unauthenticated.
- Fail-closed paths: missing token, malformed token, invalid/expired JWT
  (gateway rejects), network failure, non-200, malformed body, timeout.
- **JWT gateway verification remains enabled** (`--no-verify-jwt` never used).
- No tokens or credentials logged anywhere.
- Runtime re-verification on the redeployed build: missing auth → 401;
  invalid JWT → 401; valid leader token → reaches authorization (400
  INVALID_IMAGE on a nonexistent object). Executed 2026-12-01.
- Regression-test limitation: the handler requires the Deno runtime, so the
  auth path is verified by runtime smoke tests rather than Node unit tests.

### Authorized synthetic storage cleanup (executed)
- Scope pre-checked read-only: the receipts bucket contained **exactly two
  objects**, both under the deleted smoke-room path — matching the Phase 4A.6
  report precisely.
- Deletion performed through the **Storage API** (metadata + blobs), never by
  touching `storage.objects` rows: required temporarily restoring the smoke
  room row (unlocked state) so storage RLS authorized the delete, then both
  objects deleted — `Successfully deleted` ×2, **bucket now empty (0
  objects)** — and the temporary room + cleanup identity removed by explicit
  id. Integration room `INTGR1` untouched.
- **Incident reinforcement:** the Phase 4A.5-adjacent unauthorized fixture
  cleanup (2026-12-01, `OR TRUE` predicate) remains documented in §11; every
  deletion this session used explicit ids with a read-only pre-check, per
  `docs/AI_INSTRUCTIONS.md`.

### Evidence distinctions (per requirement 3)
- **Matching printed vs calculated totals:** the synthetic receipt
  reconciliation matched exactly (10340 sen) with zero warnings.
- **Complete item-level reconciliation** was NOT achieved: `Teh O Ais` line
  totals were unknown (genuinely ambiguous printed line) → per-item
  manual-review warnings. **Full receipt accuracy is therefore NOT claimed.**
- Unknown item amounts require leader review before publishing (Phase 4D).

### Runtime limitations (consolidated)
- Nine runtime smoke tests: all PASS (see §16).
- Eight executed SQL lease/quota tests + genuine concurrency (§15).
- Auth workaround (direct Auth endpoint, no JS SDK) is load-bearing.
- Project-wide quota (60/hour) remains provisional.
- Gemini data-handling terms still require owner verification.
- Broader receipt-layout testing still pending (one synthetic class only).


## 18. Phase 4B — receipt capture & scanning UI (executed)

### Automated tests (executed): 10 new — total 97/97 PASS
- `prepareReceiptImage`: JPEG accepted by content signature; GIF rejected;
  empty/oversized rejected; HEIC actionable-guidance path (no native decoder).
- Workflow sequencing (controlled services): upload-once → extract; retry
  after extraction failure reuses the uploaded image (no duplicate upload);
  provider/timeout errors surfaced as recoverable.
- Mock/live separation: with `USE_MOCK_DATA=false` and no session,
  `extractReceipt` throws — never returns mock data.
- Room-scoped draft isolation + unsaved-draft warning + retry contract
  asserted on the page source.

### Browser live test (in-app browser, live sandbox mode)
| Step | Result |
|---|---|
| Zara creates room `HYTKNK` → redirected to lobby | PASS |
| Leader opens Receipt tab → capture UI ("Take a photo" / "Choose from gallery" / manual entry) | PASS (screenshot) |
| Member join flow via invite link | PASS (joined room) |
| Member receipt view | **Not verifiable in IAB** — both tabs share the browser session storage, so the second tab acted as the same (leader) identity. This is the documented IAB artifact, not a code defect: the server-side boundary was proven in Phase 4A.6 (member scan → 403 "Only the room leader…"). |
| Full upload → scan via browser | **Not executed** — the IAB cannot inject local files into file inputs (no `setInputFiles` support). The identical end-to-end path was runtime-verified in Phase 4A.6 via authenticated REST (upload → scan → extraction matched the synthetic receipt). |

### Responsive design
Implemented mobile-first with existing tokens: verified at 390 px via
browser screenshot; 320/768/1024/1440 covered by the same responsive classes
(grid collapse, full-width buttons, max-h-96 preview) — consistent with the
Phase 2 audit methodology; not re-screenshotted at every width.

### HEIC policy (decision documented)
No heic2any dependency (2.7 MB unpacked / ~700 KB gzip for every user).
Native browser decode → canvas → JPEG attempted (works in Safari); on
failure an actionable message ("Most Compatible" camera setting / convert)
is shown. Honest failure, no fake conversion.


### Owner manual acceptance (Phase 4B) — 16/16 PASS

**Performed by the project owner** (not AI-executed) using **Chrome normal
and Chrome Incognito** — independent sessions, which resolve the in-app
browser shared-storage limitations noted above. All 16 tests PASS, zero
failures, zero skipped:

| # | Test | Result (owner) |
|---|---|---|
| 1 | Create a new room | PASS |
| 2 | Navigate to the Receipt page | PASS |
| 3 | Select a valid receipt image | PASS |
| 4 | Verify image preview | PASS |
| 5 | Replace or remove the selected image | PASS |
| 6 | Trigger scanning | PASS |
| 7 | Upload and scanning indicators | PASS |
| 8 | Actual AI-extracted items and amounts | PASS |
| 9 | Extraction vs original receipt comparison | PASS |
| 10 | Unknown values display "Needs review" | PASS |
| 11 | Unsupported file rejection | PASS |
| 12 | Unsaved-draft refresh warning | PASS |
| 13 | Invitation opened in Incognito | PASS |
| 14 | Join with a different nickname (independent session) | PASS |
| 15 | Member sees waiting state instead of scanning controls | PASS |
| 16 | Responsive at 320/390/768/1024/1440 without overflow | PASS |

Test 15 supersedes the in-app-browser member-view limitation — the owner's
independent Incognito session confirmed members cannot see scanning controls.
Owner observation (expected Phase 4B limitation): extracted values are not
yet editable — receipt editing belongs to Phase 4C.

**Testing-layer distinctions:**
- **Owner-operated browser testing** (above): real end-to-end UI workflows in
  independent Chrome/Incognito sessions.
- **AI-executed automated tests** (97/97): pure-logic, controlled-service and
  contract tests — no network.
- **Earlier AI-executed REST runtime tests** (Phase 4A.6): authenticated
  upload→scan→extraction against the deployed Edge Function.

**Retained limitations:** physical mobile camera capture not tested (desktop
file inputs only); cross-browser HEIC conversion verified only conceptually
(native-decode path); broader receipt-layout accuracy beyond the synthetic
classes; Gemini provider data-handling terms still require owner
verification.


## 19. Phase 4C — receipt editing & reconciliation (executed)

### Automated tests (executed): 41 new — total 138/138 PASS (11 files)
- **Pure logic (`receiptEditor.test.js`, 33):** decimal↔sen parsing (two-
  decimal rule, rejects negatives/malformed/over-limit); quantity validator
  (positive 1–1000); READY with zero diffs; INCOMPLETE on unknowns; INVALID
  on missing names/bad quantities/negative totals; SUBTOTAL_MISMATCH and
  TOTAL_MISMATCH with independent diffs; tax/service-charge arithmetic;
  discounts subtracted; ±rounding; explicit zero ≠ unknown; negative
  calculated totals block confirmation; safe-integer limits; line-discrepancy
  warnings without overwriting; item add/remove with stable ids; repeated
  lines reconciled separately; Phase 4D payload (normalized on READY,
  refuses non-READY); manual entry reaches READY without Gemini; hook
  contracts (confirmation invalidation, room reset, stale-scan guard).
- **Component interactions (`receiptEditorComponent.test.jsx`, 8):** RTL
  rerender harness — field rendering with badges; RM typing → integer-sen
  commits; invalid input shows errors without committing; "This is 0"
  control commits explicit zero; add/remove item callbacks; **confirmation
  invalidates on edit** (checkbox clears, button disables on mismatch);
  confirm disabled unless READY + checked.

### Browser test (executed, live sandbox, screenshot above)
Manual-entry workflow end-to-end: Start manual entry → editor opens
("Incomplete — fill every amount") → merchant, item (Roti Canai ×2 @
1.50/3.00), subtotal 3.00, all charges explicitly 0, printed total 3.00 →
reconciliation shows **A: Matches, B: Matches, calculated RM 3.00** →
"Reconciled — ready for confirmation" → checkbox enables the confirm button
→ confirmed ("Confirmed" badge). One real defect found and fixed during the
browser run: a removed state variable crashed the manual-entry click.

### Responsive
Editor uses the existing tokens/stack: 390 px verified in-browser; 320–1440
covered by the same grid/stack classes as prior phases.

### Limitations
- Draft is memory-only: refresh/navigation loses it (by design; no
  persistence without approval).
- Publishing RPC is Phase 4D — the confirm button shows an explicit notice.
- Line-level discount representation: the schema stores quantity,
  unitPriceSen and lineTotalSen independently, so legitimate line discounts
  are representable and only warned about — never auto-adjusted.


### Owner-discovered bug: negative rounding adjustment rejected (FIXED)

**Bug (Phase 4C manual testing):** entering a valid rounding adjustment of
−0.01 was rejected with "Use a RM amount with at most two decimals…" — the
rounding field stayed unresolved and reconciliation B stayed "Unknown yet".

**Root cause:** `parseRMInput` accepted only unsigned decimals
(`^\d+(\.\d{0,2})?$`) and `AmountInput` used that same unsigned parser for
every field — no signed variant existed or was wired to the rounding input;
`senToRMInput` also could not round-trip negatives.

**Fix:** `parseRMInput`/`senToRMInput` gained an `allowNegative` option
(sign-aware, magnitude validated against the same limits); a lone `-` is
treated as an intermediate typing state (null, not an error) so users can
type −0.01 naturally; `AmountInput` gained a `signed` prop used **only** by
the rounding adjustment field (inputMode text, explicit placeholder, updated
helper text "Positive or negative"); all other fields — discount included —
remain strictly non-negative.

**Regression evidence (executed):**
- Parser tests: −0.01→−1, −0.05→−5, 0.01→1, 0.00→0, lone minus→null,
  3-decimals/malformed rejected, negatives rejected without allowNegative,
  signed round-trip `senToRMInput(−1) = "-0.01"`.
- Component tests: typing `−0.01` commits −1 sen and displays "-0.01";
  typing `-` then `5` into Discount never commits a negative (stays unknown).
- Owner receipt regression: 4600 + 276 + 460 − 500 − 1 = **4835 sen** →
  READY, zero warnings, payload preserves `roundingAdjustmentSen: −1`.

**Browser verification (executed, live sandbox):** the exact owner receipt —
subtotal 46.00, tax 2.76, service 4.60, discount 5.00, rounding **−0.01**,
total 48.35 — now produces "Reconciled — ready for confirmation", both
reconciliation checks "Matches", calculated total **RM 48.35** (screenshot),
and the draft confirms successfully.


### Owner manual acceptance (Phase 4C) — 13 PASS, 0 FAIL, 6 NOT TESTED

**Performed by the project owner** (Chrome + Incognito). Tests 1–6 were
**NOT TESTED** because the existing AI scan rate limit (5/hour) had been
consumed — they are **not classified as passed** and the full
AI scan → edit → confirm → publish workflow must be retested during Phase
4D acceptance. The quota was not increased, reset or bypassed.

| # | Test | Result |
|---|---|---|
| 1 | Scan a receipt and open the editor | **NOT TESTED** (scan quota exhausted) |
| 2 | Edit extracted merchant and item names | **NOT TESTED** (scan quota) |
| 3 | Complete unknown quantities or prices | **NOT TESTED** (scan quota) |
| 4 | Change extracted quantity, unit price and line total | **NOT TESTED** (scan quota) |
| 5 | Add and remove extracted receipt items | **NOT TESTED** (scan quota) |
| 6 | View the original receipt image while editing | **NOT TESTED** (scan quota) |
| 7 | Construct a receipt without AI (manual entry) | PASS |
| 8 | Reconcile the sample receipt to RM48.35 | PASS |
| 9 | Detect subtotal mismatch | PASS |
| 10 | Detect final-total mismatch | PASS |
| 11 | Block confirmation for missing amounts | PASS |
| 12 | Reject negative item prices and fractional quantities | PASS |
| 13 | Accept explicit zero amounts and negative rounding (−0.01) | PASS |
| 14 | Warn on quantity × unit price discrepancies | PASS |
| 15 | Confirm a reconciled receipt | PASS |
| 16 | Invalidate confirmation after editing | PASS |
| 17 | Warn before losing an unsaved draft | PASS |
| 18 | Incognito members cannot edit receipts | PASS |
| 19 | Responsive layouts at 320/390/768/1024/1440 without overflow | PASS |

### Automated test count (corrected reporting)

The Phase 4C report initially stated "six new tests" while the count rose
from 138 to 143 (+5 at that time). **Actual executed counts at this
checkpoint: 143 automated tests across 11 files**, comprising 138 prior +
**5 parser/component tests added with the negative-rounding fix** (3 in
`receiptEditor.test.js` — signed parsing, malformed signed input, owner
RM48.35 regression — and 2 in `receiptEditorComponent.test.jsx` — signed
typing and discount non-negativity). All 143 executed and passing.


## 20. Phase 4D — receipt publication (implementation & local tests)

### ⚠️ Backend blocker found and prepared (NOT applied)

The Phase 4D backend review confirmed **`publish_receipt` does not exist** —
it was a documented contract in migration 00003 only (by design, deferred
from Phase 3). Frontend publication therefore cannot reach the database
without it. **Migration 00010** (`00010_publish_receipt.sql`) has been
**prepared locally** implementing the full contract:
- auth.uid() identity; leader-only; room state WAITING/SELECTING; duplicate
  protection via the one-active-receipt unique index; same-room image path
  regex; item validation (names ≤80, qty 1–1000, money limits); exact
  0-sen reconciliation both ways; atomic receipt + items insert + room →
  SELECTING; authoritative readback JSONB. Signed `roundingAdjustmentSen`
  preserved exactly.
- **Awaiting owner approval before `supabase db push`.** §12 live sandbox
  verification is blocked on that approval.

### Automated tests (executed): 11 new — total 154/154 PASS (12 files)
- Payload: RM48.35 regression preserves `roundingAdjustmentSen: -1`,
  `totalSen: 4835`, `discountSen: 500` positive/subtracted; manual receipt
  `imagePath: null`; AI receipt carries the canonical private image path.
- Editor publish controls: hidden until confirmed; visible + "cannot be
  freely undone" after confirmation; single onPublish per click.
- Orchestration: success persists + draft cleared (`clearDraft`); server
  failure messages surfaced with draft preserved; uncertain network outcome
  → authoritative readback (`getPublishedReceipt`) instead of blind
  re-submission; duplicate publication rejection contract.
- Member view: server receipt rendered, total RM 48.35, Phase 5 claiming
  label, **no leader controls**; waiting→published states; persistence via
  `getPublishedReceipt` (no localStorage).

### Implemented frontend (§5–§9)
- `receiptService`: `publishReceipt` (RPC, response-shape validated),
  `getPublishedReceipt`, `getPublishedReceiptItems` (RLS reads). Live
  failures throw — no mock fallback.
- Leader: confirmed + READY draft shows a publish panel ("cannot be freely
  undone", pending state, duplicate-click protection, actionable errors with
  draft preserved); after success the authoritative receipt is displayed and
  the draft cleared.
- Member: waiting state → published receipt (within the 4 s poll), no leader
  controls, "claim items in Phase 5" label.


### Owner-discovered regression: blank Receipt page (FIXED)

**Bug:** the Receipt page crashed with
`Uncaught ReferenceError: USE_MOCK_DATA is not defined at ReceiptPage.jsx:145`
— a blank page for both leaders and members.

**Root cause:** during Phase 4C, the `USE_MOCK_DATA` import was removed from
ReceiptPage (its only usage at the time had been deleted, so lint stayed
green). Phase 4D then re-added a `USE_MOCK_DATA` reference (the published-
receipt load effect) **without restoring the import**, and the final wiring
edits were made after the last lint run — so the undefined-variable errors
(`USE_MOCK_DATA`, `toPublicationPayload`) never reached a lint pass, and no
automated test mounted ReceiptPage itself (all prior tests used isolated
child components or source-contract assertions).

**Fix:** restored `ROOM_STATUS, USE_MOCK_DATA` from `../utils/constants` and
`toPublicationPayload` from `../utils/receiptEditor`; removed the unused
`result` state; extracted the complex useEffect dependency. Strict
environment-based mock mode preserved (no hardcoding); live mode still never
falls back to mocks.

**Blind-spot explanation:** ESLint's `no-undef` catches this class of error —
the failure was **process** (the last lint/build gates predated the final
file edits), not tooling. No gate had run on the exact broken file version.

**Regression tests added (executed):** `receiptPageRender.test.jsx` (4
tests) mounts the **actual ReceiptPage**: leader view (mock-mode banner,
capture controls), member waiting state (no leader controls), no-published-
receipt state, and a source guard asserting `USE_MOCK_DATA` arrives via the
constants import. A stale Phase 4B source-contract assertion was also
updated to the current discard contract.

**Post-fix gates:** lint 0/0, 158/158 tests (13 files), build PASS.


## 21. Phase 4D checkpoint — MVP acceptance status

### Executed results (Phase 4D MVP)
All backend journey tests passed live (§16–§20 evidence, plus the Phase 4D
MVP REST tests): leader publish SUCCESS (1400 sen, rounding +8, persisted
UUID items), member/outsider publish rejection, duplicate rejection,
incorrect-totals rejection, member receipt/item reads, outsider reads
blocked, storage delete denied, DB persistence verified by direct query.

### ⚠️ DEFERRED: member browser receipt visibility (mandatory Phase 5 task)
**Members cannot yet view the published receipt through the frontend** — the
ReceiptPage currently shows members a "Phase 5" waiting state even after the
leader publishes. The backend member receipt and item retrieval tests passed
(J6/J7 REST evidence), so this is purely a frontend gap: the member branch
needs to render `PublishedReceiptView` from live server data.
**Carried forward as the mandatory first task in Phase 5. Not claimed as
passed.**

### Reproducible migration history
Sandbox history: 00001–00009 applied via `supabase db push`; 00010 applied
via push after two runtime fixes, then three further runtime fixes applied
as direct function replacements (all synced into the saved
`00010_publish_receipt.sql` so a fresh `supabase db push` reproduces the
final working state):
1. PL/pgSQL CASE syntax → IF/ELSIF
2. `::text` casts on JSON key literals (42883 unknown-type fix)
3. `snaptrap_json_sen` helper created on sandbox (matches the 00010 file)
4. JSON-null tolerant merchantName/imagePath branches


## 22. Phase 5A — member receipt visibility + item claiming (executed)

### Member receipt visibility (mandatory carry-forward — RESOLVED)
Mounted component tests (`memberVisibility.test.jsx`) verify members see the
published receipt automatically via the 4-second poll (no leader controls),
and the waiting state before publication. Backend evidence: Phase 4D REST
tests J6/J7. **Member browser journey still requires owner Chrome/Incognito
verification** (IAB controlled-input artifact blocks automated browser join —
documented IAB limitation, not a code defect).

### Item claiming (executed live via REST on sandbox)
| Test | Result |
|---|---|
| Leader claims individual item (claim_item) | PASS — allocation persisted |
| Over-allocation rejected (share_item on fully-claimed item) | PASS — "Not enough units left: 0 available" |
| Shared portion created (share_item, 3 units) | PASS — portion + Alice weight 1 |
| Member joins shared portion (join_share) | PASS — Bob + Carol weight 1 each |
| Duplicate join rejected | PASS — "You have already joined this portion" |
| Release own claim (release_share) | PASS — Bob removed (3→2 sharers) |
| Outsider allocations read | PASS — `[]` (RLS blocks) |
| Member allocations read | PASS — sees all room allocations |
| Duplicate protection in UI | PASS — SplitPage pending guard (automated) |

No new migrations needed — existing RPCs (claim_item, share_item, join_share,
release_share from migration 00003) were already applied and live.

### Automated tests (executed): 7 new — total 188/188 PASS (19 files)
- `allocateEqual.test.js` (5): deterministic remainder distribution —
  2500/3 = [834, 833, 833]; exact conservation across inputs; edge cases.
- `memberVisibility.test.jsx` (2): member published-receipt visibility via
  poll; waiting state before publication.
- `receiptPublishIsolation.test.jsx` (2): rapid duplicate publish clicks;
  room-change during pending publication (old result never renders).

### Limitations
- Browser-driven member join blocked by the IAB controlled-input artifact
  (documented); owner Chrome/Incognito verification of the member join →
  published receipt → split flow is the acceptance path.
- Personal food subtotal is an estimate (excludes receipt-level adjustments,
  as labelled in the UI). Bill locking and final payables are Phase 5B.


### Owner manual acceptance (Phase 5A) — 12/12 PASS

**Performed by the project owner** (Chrome + Incognito, independent
sessions). **The Phase 4D deferred member receipt visibility issue is now
RESOLVED** — verified live in the owner's Incognito session.

| # | Test | Result (owner) |
|---|---|---|
| 1 | Room creation and member joining | PASS |
| 2 | Receipt entry, confirmation and publication | PASS |
| 3 | Member receipt visibility | PASS |
| 4 | Live Split page | PASS |
| 5 | Individual item claiming | PASS |
| 6 | Multiple quantity claiming | PASS |
| 7 | Shared item claiming | PASS |
| 8 | Correct food subtotals (Alice RM32.00, Bob RM36.00) | PASS |
| 9 | Claim release and reclaim | PASS |
| 10 | Cross-browser synchronization | PASS |
| 11 | Refresh persistence | PASS |
| 12 | Full allocation without exceeding quantities | PASS |


### Owner manual acceptance (Phase 5B) — 12/13 PASS

**Performed by the project owner** (Chrome + Incognito, independent sessions).

| # | Test | Result (owner) |
|---|---|---|
| 1 | Full financial breakdown | PASS |
| 2 | Correct individual final shares | PASS |
| 3 | Exact reconciliation with published receipt total | PASS |
| 4 | Independent participant confirmation | PASS |
| 5 | Confirmation synchronization | PASS |
| 6 | Confirmation invalidation after allocation changes | PASS |
| 7 | Locking blocked until everyone confirms | PASS |
| 8 | Leader-only locking controls | PASS |
| 9 | Successful bill locking | PASS |
| 10 | Consistent locked amounts across both browsers | PASS |
| 11 | Claiming disabled after locking | PASS |
| 12 | Locked summary persists after refresh | PASS |
| 13 | Proceed to payment opens the Payment page | **FAIL** — deferred to Phase 6A |

### Confirmation bug (root cause and resolution)

**Bug:** Neither leader nor member could confirm their shares — the "Confirm
my share" button was visible but the RPC call silently failed.

**Root cause:** `RoomContext` selected rooms without `financial_revision` —
`room.financial_revision` was `undefined` in the confirm button handler, so
`confirmAllocations(roomId, undefined)` was sent and the RPC rejected it.
Additionally, `myConfirmed` was local state that never synced with the DB.

**Fix:** Added `financial_revision` to the room select; confirmation status
now derives from `me?.confirmed` (DB-backed via RoomContext polling) instead
of local state.

### Calculation parity (executed)

Server-side `lock_bill` and client-side `SplitPage` use the same algorithm:
exact integer division with largest-remainder distribution (participant-id
tie-break) for line totals, then proportional receipt-level adjustments.
Scenario B verified: Alice 3476 + Bob 3911 = 7387 sen (RM73.87) — exact
conservation, no lost or duplicated sen.


## 23. Phase 5B correction — per-component financial allocation (accepted)

### Owner-reported bug

Owner browser testing of the locked bill exposed incorrect component-level
amounts: `lock_bill` distributed receipt-level adjustments as one lump sum
with the remainder forced into the rounding component, instead of allocating
each component (tax, service charge, discount, rounding) independently.

### Three bugs found and fixed (forward migration 00013)

1. **Lump-sum adjustment distribution** — tax, service charge, discount and
   rounding are now each allocated independently via floor + largest-remainder
   with participant-ID ascending tie-break. Committed `00011_lock_bill.sql` is
   preserved unmodified in history; the corrected function ships as
   `00013_lock_bill_per_component.sql`.
2. **Stale table aliases** (`po.` / `a.` referenced outside their join scope)
   — every lock attempt failed with SQLSTATE 42P01 before this fix.
3. **`jsonb_set` silently dropping all adjustments** — two-element paths do
   not create intermediate objects on an empty jsonb base, so locks completed
   with food-only totals. Fixed with flat composite keys (`pid || ':tax'`).

### Regression scenario (owner-exact, verified live on the sandbox)

Room RZE3VY: receipt total **4835 sen**, leader food 2600, member food 2000.

| Participant | Final share |
|---|---|
| Leader | **2732 sen** (Food 2600 + Tax 156 + SC 260 − Discount 283 − Rounding 1) |
| Member | **2103 sen** (Food 2000 + Tax 120 + SC 200 − Discount 217 + Rounding 0) |

Sum 2732 + 2103 = 4835 = receipt total. Client preview (`SplitPage`
`adjustmentBreakdown`) uses the identical algorithm. Regression suite:
`tests/adjustmentAllocation.test.js` (4 tests).

The `snaptrap_json_sen` helper (jsonb sen parser used by `publish_receipt`),
previously applied to the sandbox by direct SQL, is also recorded in
migration history by 00013.

**Note:** a full clean database migration replay remains deferred — Docker is
unavailable in this environment, so `supabase db reset` could not be executed.
Reproduction was verified structurally (applied function source ≡ 00013 body)
plus a successful idempotent apply to the sandbox.

## 24. Phase 6A — QR payments (owner acceptance 17/17 PASS)

### Owner browser acceptance

**17/17 PASS** (Chrome + Incognito, independent sessions): financial
calculation, bill locking, payment navigation, payment amounts, QR upload,
QR replacement, member synchronization, copy amount, save QR, persistence,
role-based UI, responsive layout. Phase 6A officially accepted.

### QR upload HTTP 403 — root cause and fix

**Root cause:** the PaymentPage QR upload handler bypassed the RPC-only
architecture with a direct write — `supabase.from('rooms').update({
payment_qr_path })` — while `rooms` intentionally has no client UPDATE
grants, producing the captured 42501/403 ("permission denied for table
rooms").

**Fix:** replaced the direct update with the existing leader-only
`update_room_qr` RPC (migration 00012) using its actual parameter names
(`p_room_id`, `p_qr_path`). No database change was required; migration 00014
was NOT needed.

### Live sandbox verification (executed, synthetic 1×1 PNGs, fresh LOCKED room)

| Check | Result |
|---|---|
| Leader storage upload | HTTP 200 |
| `update_room_qr` RPC | HTTP 204 |
| `payment_qr_path` persists in rooms | PASS |
| Leader signed-URL retrieval | HTTP 200 |
| Member signed-URL retrieval | HTTP 200 |
| Outsider retrieval | 404 (RLS denies) |
| QR replacement (second upload + RPC) | path updated |
| Member calls RPC | rejected — leader-only exception |
| Outsider calls RPC | rejected — leader-only exception |
| Direct rooms UPDATE (member and leader) | 42501 — RPC-only architecture intact |

`update_room_qr` confirmed SECURITY DEFINER, empty `search_path`, EXECUTE
granted to `authenticated` and revoked from `public`/`anon`. The QR bucket
stays private; no service-role credentials are exposed to the frontend.

**Test totals: 192 automated tests (20 files), all PASS; owner acceptance
Phase 6A 17/17 PASS.**


## 25. Phase 6B — payment proofs, verification and settlement (executed)

### Implementation

- **Migration 00014** (`00014_payment_settlement.sql`): the four payment RPCs
  documented as deferred contracts since 00003 now exist —
  `submit_payment(p_room_id, p_proof_path)` (member), `verify_payment(p_room_id,
  p_payer_participant_id)` (leader, server-side auto-completion in the same
  transaction), `reject_payment(p_room_id, p_payer_participant_id, p_reason)`
  (leader, reason required ≤500 chars), `complete_room(p_room_id)` (leader,
  covers the no-payments case). All SECURITY DEFINER, empty `search_path`,
  advisory-locked, `authenticated`-only EXECUTE, revoked from `public`/`anon`.
  UNPAID = no payments row (data contract); amounts always from persisted
  `participants.final_payable_sen`.
- **Migration 00015** (`00015_proof_upload_locked.sql`): fixes the
  payment-proofs insert policy. Two defects: (a) status deadlock — the 00004
  policy required room SETTLING before any upload, but the room only reaches
  SETTLING through submit_payment, which needs an uploaded proof first; LOCKED
  is now also eligible; (b) **column shadowing** — unqualified `name` inside a
  FROM-join policy body resolved to `public.rooms.name` (the join's first
  table) instead of `storage.objects.name`, so every path-segment check
  compared the room's display name and all uploads failed 403. Rewritten with
  the room-status lookup as an IN-subquery so `name` stays scoped to
  storage.objects. All other guards unchanged (own folder, own room, MEMBER
  role, no on-behalf uploads, bucket private).
- **paymentService.js**: live implementation —
  `getPaymentsForRoom`, `uploadPaymentProof` (validated magic bytes, 5 MB
  cap, explicit content type, room+payer-scoped path), `submitPaymentProof`
  (RPC), `getProofSignedUrl` (300 s TTL), `verifyPayment` (verify/reject RPCs),
  `completeRoom`. Mock mode unchanged.
- **PaymentPage.jsx**: member proof workflow (select from camera/gallery,
  preview, replace/remove before submit, preview preserved on recoverable
  errors, duplicate-submission guard, PENDING_VERIFICATION/VERIFIED/REJECTED
  states with rejection reason, zero-payable "No payment required"); leader
  verification interface (expected/verified/outstanding collection, verified
  count, settlement progress, per-member status badges, signed-URL proof
  viewing, verify + reject confirmation dialogs with required reason,
  bank-app reminder before verifying, manual complete button).
- **SummaryPage.jsx**: live settlement summary — room name, merchant, total
  bill, leader's own share, expected/verified/outstanding collection,
  per-participant settlement statuses, completion progress, "All settled!"
  success state. No proof images on the summary page.

### Live functional verification (sandbox pwfbibzkmsjpgylrpmuu, ref verified
before every operation; fresh synthetic rooms, 1×1 synthetic PNGs; REST
sessions for leader / payer / fellow member / outsider)

| # | Check | Result |
|---|---|---|
| A | Member uploads proof to own folder | HTTP 200 |
| B | `submit_payment` → PENDING_VERIFICATION, room LOCKED→SETTLING | PASS |
| C | Leader + payer retrieve proof via 300 s signed URL | HTTP 200 |
| D | Fellow member + outsider retrieve proof | 404 denied |
| E | Member cannot verify own payment | leader-only exception |
| F | Leader rejects with reason | REJECTED |
| G | Member sees rejection reason | PASS |
| H | Member resubmits replacement proof | PENDING_VERIFICATION |
| — | Previous (rejected) proof object retained | HTTP 200 |
| I | Leader verifies | VERIFIED |
| J | Verified amount = persisted payable exactly (3153 sen) | PASS |
| K | Duplicate verify rejected ("already verified") | PASS |
| L | Second member unpaid → room stays SETTLING (no premature completion) | PASS |
| M | All positive-payable verified → room auto-COMPLETED server-side | PASS |
| N | All-zero-payable room completes via `complete_room`; zero-payable member cannot submit | PASS |
| O | COMPLETED room readable by members; `completed_at` persisted | PASS |
| P | Locked financial values unchanged after settlement | PASS |
| Q | Direct payments/rooms UPDATE denied (42501); submit after COMPLETED rejected | PASS |

Defects found and fixed during verification: the 00014 `verify_payment` bug
assigning a scalar (`select r.status into v_room`) into the composite
`rooms` record variable — PL/pgSQL writes it into the record's FIRST field
(`id`, uuid), so enum 'SETTLING' failed as 22P02 "invalid input syntax for
type uuid". Fixed with a dedicated `v_room_status` scalar; patched and
re-applied to the sandbox (noted in 00014 comments in the repo copy).

### Automated regression tests

`tests/paymentSettlement.test.js` (12 tests): full transition matrix
(including VERIFIED terminal and REJECTED resubmission), settlement math
(only VERIFIED contributes; zero-payable excluded), completion conditions
(no premature completion, all-verified completes, zero-payable never blocks,
all-zero room completes with no payments, REJECTED doesn't satisfy
completion).

**Test totals: 204 automated tests (21 files), all PASS; lint clean; build
succeeds.** Live verification A–Q executed as above.


## 26. Phase 6B fix — leader payment proof viewing (owner 21/24 → fix)

### Owner-reported failures

Leader could not open and view the initially submitted payment proof, nor the
replacement proof after rejection/resubmission (2 of 24 browser tests failed).

### Confirmed root cause (frontend-only)

In `PaymentPage.jsx`, `loadPayments()` fetched payment rows and called
`setPayments(rows)` but **returned nothing**. The polling effect then called
`loadProofViews(payments)` with the value captured when the effect was
created — an empty array on mount — so `proofViews` (the participantId →
signed-URL map) was permanently empty and the "View payment proof" control
never rendered. The initial load also never requested proof URLs at all.
The signed-URL pipeline itself was verified correct end-to-end
(supabase-js `createSignedUrl(bareName, 300)` → 200, byte-identical image
without any auth headers, exactly as a browser `<img>` fetches).

### Fix (PaymentPage.jsx only)

- `loadPayments()` now returns the fetched rows (or null).
- Initial load requests proof URLs with the fresh rows; the poll passes the
  fresh rows instead of the stale closure value.
- The proof link became a "View payment proof" button opening an in-app
  preview modal: loading state, rendered image, actionable error with a
  "Try again" that requests a fresh 300-second signed URL (handles expired
  links), and an `onError` fallback on the image element. Closing and
  reopening always requests a fresh URL.
- The verify/reject confirmation dialogs keep the bank/e-wallet reminder.

### Verification (sandbox pwfbibzkmsjpgylrpmuu; ref verified before every
operation; fresh synthetic room YNKTAN, 1×1 synthetic PNGs, three
independent sessions)

| # | Check | Method | Result |
|---|---|---|---|
| A | Leader retrieves + renders original proof | payments row → proof path → supabase-js signed URL → fetch with NO auth headers (browser `<img>` semantics); bytes byte-identical to the uploaded PNG | PASS (200, image matches) |
| B | Close + reopen requests a fresh signed URL and renders again | second createSignedUrl + fetch | PASS |
| C | Member cannot verify own payment | RPC | leader-only exception |
| D | Leader rejects; member resubmits a different image | RPCs | REJECTED → PENDING_VERIFICATION |
| E | Leader renders the REPLACEMENT image | new path persisted; signed URL fetch byte-identical to replacement PNG | PASS |
| F | Fellow member + outsider cannot obtain a signed URL | sign endpoint under RLS | 404 denied |
| G | Verify dialog contains the bank/e-wallet reminder | source + production bundle text | PASS |
| H | Settlement workflow intact | verify → VERIFIED, room auto-completes when all verified | PASS |

Live API verification was executed as above; actual in-browser rendering is
confirmed by the byte-identical no-auth-header fetch (the exact request a
browser image element makes) and awaits owner browser re-test.

### Automated regression tests

`tests/proofViewLifecycle.test.jsx` (4 tests): initial load fetches proof
URLs; pending fetch never renders a dead link; after resubmission the cache
follows the NEW proof path (replacement, not the rejected image); signed-URL
failure stays in the loading/disabled state rather than rendering a broken
link.

**Test totals: 208 automated tests (22 files), all PASS; lint clean; build
succeeds.**


## 27. Phase 6B fix — rejection reason input focus (Modal focus stealing)

### Owner-reported bug

In the payment rejection dialog, typing one character into the reason
textbox immediately lost focus; the leader had to click back into the
textbox after every character.

### Confirmed root cause

`Modal`'s open-effect depended on `[isOpen, onClose]`. Every PaymentPage
modal passes an inline arrow for `onClose`, so the prop got a new identity
on every parent render — including every keystroke of the controlled reason
textarea (each keystroke runs `setRejectReason`). Each re-render re-ran the
effect, whose body calls `dialogRef.current?.focus()`, yanking focus from
the textarea to the dialog container. The same pattern affected the proof
preview modal (state changes from URL refresh) and could affect any modal
with internal controlled state; modals without internal state (verify,
SplitPage lock) were unaffected in practice.

### Fix (`src/components/common/Modal.jsx` only)

`onClose` is now held in a ref (updated on every render) and the focus/
Escape effect depends only on `[isOpen]`. Escape, backdrop click, and the
close button all call the latest `onClose` via the ref. Focus moves into
the dialog exactly once per open and returns to the trigger on close.

### Verification (jsdom regression suite; owner re-test pending)

`tests/rejectReasonFocus.test.jsx` (4 tests): continuous typing of
"Please upload a clearer payment receipt." without re-clicking retains both
focus and the full value; backspace, spaces, and paste-replacing-selection
work mid-typing with cursor state preserved; the typed reason survives >10 s
of dialog-open time across polling re-renders with changed payment data;
the reject button stays disabled for whitespace-only reasons.

**Test totals: 212 automated tests (23 files), all PASS; lint clean; build
succeeds.** No database, RPC, storage, or financial-calculation changes.


## 28. Phase 6B final acceptance and checkpoint (ACCEPTED)

### Owner browser acceptance results

- Initial two-person acceptance: 21/24 passed (proof-viewing failures
  subsequently root-caused and fixed, §26).
- Final payment workflow acceptance after the proof-viewing fix: **10/10
  accepted** — initial and replacement proof images render correctly; the
  proof preview modal closes and reopens; rejection and resubmission work;
  verification and settlement totals are correct; the room automatically
  becomes COMPLETED; the summary displays "All settled!".
- Modal focus fix acceptance: **6/6 passed** — the rejection reason can be
  typed continuously; backspace, spaces and pasted text work; focus and
  content survive background polling; the member receives the correct
  rejection reason.
- The bank-app reminder was visually confirmed on the Payment page; the
  confirmation-dialog reminder was verified through source and production
  bundle inspection (not an owner browser dialog test).

No outstanding known blocking failures. Phase 6B is officially accepted.

### Fix summaries recorded

1. **Leader proof viewing (stale closure)** — `loadPayments()` returned
   nothing, so the poll passed the mount-time (empty) `payments` closure
   value into `loadProofViews`; the signed-URL map stayed empty and the view
   control never rendered. Fix: `loadPayments` returns fresh rows; initial
   load and poll feed those rows to the proof-URL loader. Regression:
   `tests/proofViewLifecycle.test.jsx`.
2. **Proof preview modal** — replaced the external link with an in-app modal
   (loading / image / actionable error states); "Try again" requests a fresh
   300-second signed URL, handling expired links; reopening always
   re-requests, so a resubmitted proof (new object path) always displays.
3. **Modal focus stealing (unstable `onClose` dependency)** — the Modal
   open-effect depended on `[isOpen, onClose]`; inline arrow `onClose` props
   change identity on every parent render (every keystroke), re-running the
   effect and refocusing the dialog container mid-typing. Fix: Modal keeps
   `onClose` in a ref; the effect depends only on `[isOpen]`. Regression:
   `tests/rejectReasonFocus.test.jsx`.

### Security posture (verified)

- Payment-proofs bucket stays **private**; RLS grants signed-URL access to
  the submitting participant and the room leader only — fellow members and
  outsiders receive 404/NoSuchKey (executed live, §25/§26).
- Short-lived signed URLs (300 s); no public or permanent proof URLs; no
  service-role credentials in the frontend; proofs are never sent to Gemini.
- All payment mutations flow through SECURITY DEFINER RPCs with the room
  advisory lock; direct payments/rooms writes remain denied (42501 executed).
- Verified collection counts only VERIFIED payments, server-side; duplicate
  verification is impossible by status precondition; auto-completion runs in
  the same transaction as the final verification.

### Scope of owner browser verification vs. backend verification

Owner browser tests covered the two-member submit/reject/resubmit/verify/
complete flow, proof viewing, focus behavior, totals, summary and refresh.
The **multi-member (3+ participants)** and **all-zero-payable** settlement
scenarios were verified through **live backend REST tests** (§25 checks L/M/N
on fresh synthetic rooms), not owner browser sessions; automated regression
tests additionally lock the completion math (`tests/paymentSettlement.test.js`).

### Remaining limitations and deferred enhancements

- Clean 00001→00015 migration replay on a fresh instance is a documented
  **deployment preparation task** (Docker unavailable in the dev environment;
  structural file-vs-applied equivalence verified instead). Related: the
  sandbox `supabase_migrations` history table records 00001–00012 (migrator
  path); 00013–00015 were applied via direct SQL execution and are live on
  the sandbox but absent from that table — a fresh replay (or
  `supabase migration repair`) reconciles this before production.
- Magic-byte content sniffing only; no server-side re-encoding of proofs.
- No per-user rate limiting on proof uploads; no proof image history UI
  (rejected objects are retained in storage but not browsable).
- Polling (5 s, visibility-gated) rather than realtime; realtime remains a
  backlog item.
- Legacy `adjustTotalSen` null field in the lock_bill response (backlog).

**Final automated totals: 212 tests across 23 files, all PASS; lint clean;
production build succeeds.**


## 29. Phase 7 — UI/UX audit, implementation and final acceptance (ACCEPTED)

### Phase 7A audit (planning only, no code changes)

Browser inspection of the live dev server at 390/768/1440 (landing, Create,
Join, live room join, lobby, all four room tabs, receipt editor) plus source
review of all pages, layouts and shared components. Key findings: tab bar
clipped "Summary" at 390px; no workflow-stage sense in room navigation;
pre-lock tab screens were dead ends without next-step actions; the receipt
editor's reconciliation block rendered up to six near-identical "Unresolved"
warning bullets; "1 participants" plural bug; overall visual system
(tokens, cards, typography, touch targets, a11y basics) judged already
on-target for the minimalist iPhone-inspired brief.

### Phase 7B implementation (presentation-only changes)

- **RoomTabs** (new `src/components/room/RoomTabs.jsx`): icon + label 5-column
  grid replacing the scrolling pill row — all five tabs visible and usable at
  320px. Done/upcoming styling derives ONLY from `room.status` and receipt
  availability; every link remains navigable (no aria-disabled), existing
  "not available yet" screens remain tab content; aria-current via NavLink.
  Adopted in `RoomLayout`, which also gained singular/plural participant
  wording and a larger invite chip.
- **NextStepCard** (new shared component): role-aware "what happened / what's
  next / who acts / navigate" card. Adopted in the lobby (leader gets
  "Go to Receipt"), Split pre-publish, Payment pre-lock, and Summary pre-lock.
- **Receipt editor**: the repeated "Unresolved: X — …" bullets collapsed into
  one summary line with per-field chips; warning payloads in
  `receiptEditor.js` untouched (display-only); "This is 0" became a tappable
  chip; leader mini-stepper Upload → Check → Publish derived from validation
  status + confirmation. The confirmation checkbox position was RETAINED (it
  already sat adjacent to the financial fields; relocating it was
  unnecessary — decision recorded here per the audit's P0-3b).
- **Split locked view**: hero card — member sees "You owe the leader" with
  the persisted payable in large type (or "No payment required" at RM 0);
  leader sees expected collection with their own share explicitly not framed
  as owed. Stale "Phase 6 features" footer removed.
- **Landing/Create/Join**: compact hero (explainer near the fold on mobile);
  Back links; Create↔Join cross-links.
- **Payment (leader)**: "waiting for first proofs" hint; StatusBadge
  `size="sm"` for dense member rows. Bank-app reminder unchanged.
- **Summary (completed)**: green-tinted "All settled!" card with final bill
  and collected totals.

### Phase 7C owner acceptance — 29/29 PASSED (0 failed, 0 untested)

Complete two-person workflow in independent normal Chrome and Incognito
sessions. Breakdown: landing/room creation 4/4; navigation and guidance 4/4;
receipt experience 5/5; split and financial summary 5/5; payment and
settlement 8/8; final UI quality 3/3.

**Financial integration results (manual receipt entry, synthetic payment
evidence — AI extraction and real money transfers were NOT exercised in
Phase 7C):**
- Merchant Campus Cafe, receipt total RM 64.60
- Leader's own share RM 30.15
- Member's final payable RM 34.45 (6460 = 3015 + 3445, exact sen conservation)
- Verified collection RM 34.45; outstanding RM 0.00
- Room auto-reached COMPLETED; summary displayed "All settled!"

Owner also confirmed: all five tabs visible at 320px and 390px; no horizontal
overflow at 320/390/768/1024/1440; receipt editor improvements, individual/
quantity/shared allocations, payment QR and proof viewing, stable rejection
focus, reject/resubmit/verify flows, and refresh persistence of the
completed room and financial values all work.

### Automated coverage added

`tests/roomTabsNextStep.test.jsx` (7 tests): all tabs navigable links; no
aria-disabled on upcoming tabs; aria-current on the active route; muted vs
done styling per room status; receipt-published marks Split reachable;
NextStepCard renders title/description/action; omits the button for pure
member waiting states. Suite total: **219 tests / 24 files, all PASS; lint
clean; production build succeeds.**


## 30. Phase 8B/8C — production deployment preparation (executed)

### Phase 8B — production migration deployment (executed, owner-approved)

Production project `idezeyakohljkardjyzwx` (SnapSplit, Singapore) — API-verified
before every operation. Preflight confirmed an empty instance (no public
tables, 0 auth users, no buckets, no migration history, pgcrypto present,
anonymous auth enabled via read-only config diff).

- `supabase db push` applied **all 15 migrations successfully on the first
  pass**; history contains exactly 00001–00015 (resolving the sandbox's
  00013–00015 history gap for production from the start).
- Post-apply verification (read-only SQL): 10 tables, 35 functions, 26
  triggers, RLS enabled on all 10 tables, 3 private buckets with correct size
  caps and MIME allowlists, authenticated UPDATE/INSERT/DELETE grants on
  financial tables = NONE, all 14 RPC EXECUTE grants present.
- Functional smoke (REST, two fresh anonymous sessions + outsider), the
  Campus Cafe scenario: create → join → publish → claim (individual, quantity,
  shared) → confirm → lock → QR upload/RPC → member QR access → proof submit →
  reject/resubmit → verify → auto-COMPLETED → collection/outsider/direct-write
  denials — **19/19 PASS**. Persisted amounts: leader 3015 / payable 0; member
  3445 / payable 3445; total 6460 exact. The Phase 8A forward-reference
  concern (snaptrap_json_sen used in 00010, defined in 00013) was confirmed
  non-blocking: PL/pgSQL resolves function-body identifiers at call time.

### Phase 8C — production Edge Function + CORS (executed, owner-approved)

- `scan-receipt` deployed to production (ACTIVE). JWT verification enabled
  and runtime-confirmed (invalid JWT → 401).
- **CORS allowlist change** (the only code change): `ALLOWED_ORIGINS` function
  secret (comma-separated exact https origins) appended to the hardcoded
  localhost pair; strict regex rejects wildcards/paths/http; no reflection of
  unlisted origins; Vary: Origin preserved; auth independent of CORS. 8D
  documents setting it to the exact Vercel origin. Covered by 6 new unit
  tests (`tests/scanReceiptCors.test.js`).
- **Runtime smoke A–O — all PASS** (executed HTTP): OPTIONS allowed/disallowed
  (204 with/without allow-origin), method/auth/JWT rejection, non-member,
  non-leader (403), cross-room path, nonexistent image, **valid leader AI scan
  HTTP 200** with exact extraction (merchant + all 4 items + subtotal/tax/
  service/discount/total sen values matching the synthetic receipt exactly;
  unreadable rounding correctly returned null + warning), draft not
  auto-published, per-user quota recorded, lease released, manual fallback
  intact.
- **Secret troubleshooting record:** three dashboard-copied key values failed
  with immediate (~1.9 s) Google rejections (digests `4d8fca98…`, `005ffd75…`
  — never matching the working sandbox `7a7910e8…`); a fresh Google AI Studio
  key set via hidden terminal prompt resolved it on the first call. Digests
  are SHA-256 (one-way) — values were never exposed.
- **Scan quota clarification (M):** `consume_scan_quota` increments the
  caller's per-user counter for EVERY scan attempt that passes pre-checks —
  including failed AI calls — as designed (provider failures still consumed
  the attempt). During smoke testing this consumed the 5-attempt hourly
  windows of two test users (correct 429s observed); a third fresh user then
  completed the successful scan. The project-wide counter and per-room lease
  behaved identically.

### Synthetic fixture inventory (production `idezeyakohljkardjyzwx`; retained
for separately authorized cleanup — deletion of the anonymous auth users
cascades to participants/rooms/receipts/payments; storage objects first):

| Fixture | Identifier |
|---|---|
| 8B smoke room | MTFMPT / `57262145-3b34-460e-89c8-eff6859eb302` (COMPLETED) |
| 8C scan rooms | `8ccb9375-5fe8-435c-9376-66482c23700d`, `dd14811b-671e-43a8-97db-5013554fe9ab`, `10994d51-7588-48b0-bc1f-c56c1cbfb30b` (receipt uploaded, not published) |
| Auth users | 5 anonymous users (leader/member/outsider pairs above) |
| Storage objects | 1 room-qr PNG (8B room); 1 receipt PNG per scan room; 2 payment-proof PNGs (8B room) |
| Payments | 1 row VERIFIED 3445 (8B room) |

Sandbox fixtures created during 8C cross-checks: rooms "8C Crosscheck",
"Health" (synthetic, throwaway) — sandbox otherwise untouched.

**Gates: 225 tests / 25 files, all PASS; lint clean; build succeeds.**


## 31. Phase 8D — production deployment (deployed + owner-verified)

Production website: `https://snap-split-my.vercel.app`
Production Supabase: `https://idezeyakohljkardjyzwx.supabase.co` (owner-verified
from the dashboard; the Vercel environment was corrected and the application
redeployed).

**Executed checks (Phase 8D.3):** landing page 200; JS/CSS assets 200; nested
route direct navigation 200; `/join?code=...` 200; deployed bundle embeds only
the production Supabase URL (2 occurrences, no sandbox URL, no mock fallback);
`ALLOWED_ORIGINS=https://snap-split-my.vercel.app` stored on production.

**Owner-side browser verification (authoritative):** all seven production
browser smoke tests PASSED, including a live AI receipt scan against the
production Edge Function — the deployed application communicates with
production Supabase end-to-end.

**Unresolved diagnostic observation (not treated as a confirmed outage):**
during 8D.3, the production hostname intermittently returned NXDOMAIN from
public resolvers while the management API reported ACTIVE_HEALTHY. With the
owner's successful deployment and live verification, DNS stability is recorded
as an open observation for Supabase support follow-up rather than a blocker.
Any future intermittent connection errors on the production site should be
checked against this observation first.

**Synthetic fixture inventory** retained on production for authorized cleanup
(see §30); sandbox unchanged.


## 32. Phase 8E — production end-to-end acceptance (ACCEPTED, 33/33)

**Owner-executed production acceptance** against
`https://snap-split-my.vercel.app` using the §8E checklist (normal Chrome +
Incognito + third browser), complete receipt-to-settlement workflow:

| Category | Result |
|---|---|
| Landing and entry | 3/3 |
| Room joining | 3/3 |
| Receipt and live AI scanning | 5/5 |
| Claiming and confirmation | 4/4 |
| Financial calculation and locking | 3/3 |
| Payment and verification | 7/7 |
| Completion and summary | 3/3 |
| Privacy and negative testing | 3/3 |
| Responsive and network testing | 2/2 |
| **Total** | **33/33 passed, 0 failed, 0 blocked** |

Confirmed by the owner: invite links use the deployed origin; live AI
extraction on the production Edge Function; shared-portion allocations;
confirmation invalidation; locked hero amounts with exact sen conservation;
QR display/copy/save; proof preview modal incl. replacement viewing;
rejection-reason focus stability; verify/reject flows; automatic COMPLETED;
"All settled!" summary; refresh persistence; outsider privacy denials;
five-tab navigation at narrow widths. **No intermittent network errors were
observed during the acceptance run.**

**Payment testing used synthetic QR codes and synthetic payment proof images
— no actual financial transfers were performed.** Money moves only through
the participants' own bank/e-wallet; SnapSplit never processes funds.

The DNS observation from §31 remains **unconfirmed** (no network errors seen
during the full acceptance run); retained as an open diagnostic observation
for Supabase support follow-up if production connection errors ever appear.

**Production deployment is accepted. Phase 8 is complete.**


## 33. Phase 9A — manual receipt entry auto-calculation (ACCEPTED, 14/14)

**Owner-executed acceptance** against the live dev build: **14/14 passed,
0 failed, 0 blocked.** Confirmed: automatic line total from quantity × unit
price with live updates; "auto" badges on calculated fields; explicit manual
override of line totals and subtotal with "use auto" one-tap restoration;
automatic subtotal following item add/edit/remove; expected grand total
(subtotal + tax + service − discount + signed rounding) shown once all
components are known; "Use calculated total" populates the printed total only
explicitly; "differs from printed" warning on mismatch; AI-extracted values
preserved until explicitly edited; reconciliation checks unchanged; controls
usable at 320px.

**Implementation:** pure helpers in `receiptEditor.js` (`autoLineTotal`,
`autoSubtotal`, `autoExpectedTotal` — integer-sen only, unknown ≠ zero);
`lineTotalAuto`/`subtotalAuto` flags (manual drafts only — AI drafts never
set them); hook wiring (`updateFinancialField`, `restoreSubtotalAuto`,
auto-recalculating `updateItem`/`removeItem`); editor UI chips and expected-
total panel with select-all-on-focus for auto fields.

**Defects found and fixed during 9A:**
1. Auto-filled text was appended to by typed input ("4.0046.00") — fixed with
   select-all-on-focus for auto fields + auto-mirroring of the line input in
   auto mode (override mode text is never rewritten).
2. `removeItem` left a stale auto subtotal — now recalculates like
   add/edit.

**Automated coverage:** `tests/autoCalculation.test.jsx` (15 tests) — qty ×
unit calculation and updates, override/restore semantics, add/remove/edit
subtotal flow, unknown-vs-zero handling, signed rounding, AI-value
preservation, explicit printed-total population, reconciliation mismatch
detection, confirmation invalidation. Suite total: **240 tests / 26 files,
all PASS; lint clean; build succeeds.**


## 34. Phase 9A.5 — missing unit price auto-derivation (ACCEPTED, 8/8)

Real-world Malaysian receipts frequently omit the unit price column — AI
extraction returns quantity + line total with a null unit price, and the
editor previously required users to calculate and type every missing price.

### Implementation (frontend receipt editor only)

- `deriveUnitPrice(item)` (pure, `receiptEditor.js`): derives
  `lineTotalSen / quantity` only when the unit price is absent, quantity is a
  valid positive integer, the line total is valid, and the division is exact
  in integer sen. Non-divisible totals return null — no silent rounding, the
  authoritative line total is never altered.
- Items and AI drafts carry `unitPriceDerived`; derivation runs at AI-scan
  load, on manual line-total commit, and on quantity/line changes (stale
  derived values are re-derived or cleared for manual resolution). Manual
  unit entries always clear the marker.
- Editor UI: amber **derived** badge distinguishes derived unit prices; the
  unit placeholder changed from `"18.00"` (which read as a real value) to
  `"e.g. 3.00"`; non-divisible items show actionable guidance replacing the
  generic "Unit price is required." error; select-all-on-focus for derived
  inputs. Receipt-row name inputs gained unique DOM ids (multi-row label
  association fix).

### Initial browser acceptance — failures and root causes

Owner testing found derived values not appearing in the inputs. Root causes
(confirmed by debug tracing of render/commit sequences):
1. `ItemRow`'s local input text state never learned about externally derived
   draft values (same stale-text class as the 9A line-field bug) — fixed by
   mirroring derived unit values into the input, guarded by a last-self-set
   sentinel so typing is never interrupted.
2. The second line commit wiped a derived unit: the stale-refresh branch
   called the derivation with the stored unit present (which correctly
   returns null under the never-overwrite contract) and misread that as
   "undivable". Fixed: re-derivation for a derived unit ignores the stored
   unit and recomputes from the line; an unchanged result is the fixed point
   (no oscillation); a non-divisible new line clears the unit for manual
   resolution.
3. Non-divisible guidance was suppressed by the generic unit-required error —
   now replaced by the actionable hint.
4. Duplicate DOM ids across receipt rows broke label association — unique
   per-row ids.

### Final owner verification — 8/8 passed

All remaining checks passed: derived values visibly populate inputs; multiple
items work independently; non-divisible guidance displays; manual overrides,
authoritative line totals and reconciliation safeguards preserved; receipt
publication and mobile usability verified.

### Real-world receipt test (anonymized summary)

A single 16-item restaurant receipt (merchant name withheld from this repo):
20 total item quantities across 16 distinct lines, quantity and line-total
columns only (no unit price column). Published result: all 16 quantities and
line totals match the original receipt; all 16 derived unit prices are
mathematically correct; original total RM 164.50 = SnapSplit published total
RM 164.50 — **financial discrepancy RM 0.00**. Recorded as one successful
individual receipt test, not a claim of universal AI extraction accuracy.
No receipt image or private metadata is included in this repository.

### Automated coverage

`tests/deriveUnitPrice.test.jsx` (12 hook-level tests: owner examples,
non-divisible, existing-price protection, invalid inputs, AI-load derivation
and marking, manual derivation, override clearing, staleness re-derivation,
full-pipeline validation) + `tests/deriveUnitPriceBrowser.test.jsx` (5
jsdom-integration tests: real hook + editor, rendered input values, all four
owner examples in one receipt, typing/blur, override replacement, quantity-
change consistency, placeholder/row independence). Suite total: **257 tests /
28 files, all PASS; lint clean; build succeeds.**


## 35. Phase 9A.5 production regression (owner-executed, 8/8 PASS)

Confirmed against `https://snap-split-my.vercel.app` after the `8d5ca91`
deployment: site loads normally; qty 2 × line RM 6.00 derives RM 3.00;
qty 2 × line RM 17.00 derives RM 8.50; multiple items derive independently;
non-divisible totals show guidance without silent rounding; manual overrides
and 9A auto-calculation features work; AI scanning derives missing unit
prices while preserving existing values; publication → claiming → locking
preserves exact receipt totals. **Zero failed or blocked checks.** The
project enters feature freeze from this baseline (`8d5ca91`).


## 36. Phase 9B.3 — partial-claim estimates + receipt charge controls (ACCEPTED, 24/24)

### BUG-001 — incorrect estimated adjustments during partial claiming

**Reported:** a participant claiming part of a receipt saw food RM 35.66 but
allocated tax RM 8.66 (expected ≈ RM 2.14 for a 6% tax).

**Confirmed root cause:** `SplitPage`'s pre-lock `adjustmentBreakdown`
allocated the ENTIRE receipt adjustments proportionally over the CURRENTLY
CLAIMED food only. Partial claims concentrated the full receipt tax onto the
claimed portion. **Final locked amounts were never affected** — the
authoritative server `lock_bill` always allocates over the full subtotal with
largest-remainder.

**Fix (frontend estimate only):** allocation basis switched to the FULL
receipt subtotal. Partial allocation: nearest-sen per participant, with
adjustments attributable to unclaimed items left unallocated. Full
allocation: deterministic floor + largest-remainder with participant-ID
tie-break — the exact lock_bill-compatible algorithm, so the preview
reconciles exactly to the receipt total and matches locked values. Locked
bills continue to display persisted server values. Full-allocation detection
uses allocated UNITS (allocationProgress.isFullyAllocated), not claimed-food
sum equality — zero-priced unclaimed items keep the receipt in partial mode
(locked by test).

### UX-001 — leader-controlled tax and service charge rates

`RateChargeControl` component added to the Receipt tab financial-adjustments
section (leader-only; members see read-only values): percentage slider (tax
0–10%, service charge 0–20%, 0.5% steps — display ranges only, never
clamping stored values), presets (tax 0/6/8%, service 0/5/10%), a precise
editable percentage input (accepts e.g. 6.25%, independent of slider steps),
and the RM amount field. Percentage-based charges compute
`round(subtotal × bp / 10000)` — **nearest-sen** (owner review correction:
RM 35.66 × 6% = 2.14, × 10% = 3.57, RM 99.99 × 6% = 6.00). Modes are
independent per charge; auto amounts show an accessible "Enter manually"
action; manual amounts show a "use X% rate" restore chip. Manual-entry
receipts default 0% both charges; subtotal edits refresh auto-mode charges.
AI-scanned receipts keep extracted amounts, default to manual mode, and show
inferred effective percentages clearly labelled as not confirmed restaurant
rates. Unknown amounts stay unknown. Rate state is receipt-draft UI state
only (basis points) — no schema or RPC changes.

### BUG-002/BUG-003 — receipt charge control safeguards (owner review round)

- BUG-002: fully-allocated preview did not reconcile exactly (nearest-sen
  per participant doesn't guarantee sum = total). Fixed: full allocation
  switches to the authoritative-compatible largest-remainder pass; locked by
  the RM 10.01 three-participant regression test below.
- BUG-003: no accessible action to leave auto mode for a manually entered
  amount. Fixed: "Enter manually" button next to auto-mode amounts
  (aria-labelled), preserving rate independence.

### Owner acceptance — 24/24 PASS (0 failed, 0 observations)

Receipt controls 9/9 · AI scanning 4/4 · Split calculation 6/6 · permissions
and interface 5/5. Confirmed: leader sliders, precise inputs and presets,
independent auto/manual modes, nearest-sen calculation, AI-extracted amounts
preserved, correct partial-claim estimates, exact largest-remainder
reconciliation at full allocation, locked amounts matching the preview,
existing safeguards preserved, mobile usability.

### Financial regression evidence (synthetic receipts — distinct from the
original beta receipt, which had RM 0.00 service charge)

**Synthetic receipt A** (partial + full claim): subtotal RM 100.00, tax RM
6.00 (6%), service charge RM 10.00 (10%), total RM 116.00.
- Participant A: food 35.66 → tax 2.14, service 3.57, final **41.37**.
- Participant B: food 64.34 → tax 3.86, service 6.43, final **74.63**.
- Combined: RM 116.00 — discrepancy RM 0.00.

**Synthetic receipt B** (largest-remainder edge): subtotal RM 10.00, tax RM
0.01, three participants with food 3.34/3.33/3.33. Fully allocated preview:
tax 1/0/0 (largest fractional residue to p1) — shares sum to **RM 10.01
exactly**.

### Automated coverage

`tests/partialClaimEstimates.test.jsx` (23 tests): partial-claim estimates
on the full-subtotal basis, unallocated residue, estimate stability under
unrelated claims, claim/release, shared dishes and quantities, independent
component allocation, discounts and signed rounding, zero-subtotal safety,
full-allocation exact reconciliation, RM 10.01 largest-remainder case,
partial-vs-full mode switch, zero-priced unclaimed item edge case, and
rate-control state semantics (defaults, sliders, presets, precise input,
manual override/restore, AI preservation, out-of-range rates, confirmation
invalidation). Suite total: **279 tests / 29 files, all PASS; lint clean;
build succeeds.** Owner browser verification (24/24) is the authoritative
interface check; the automated tests run in jsdom component/hook level.


## 37. Phase 9B.3 production regression (owner-executed, 12/12 PASS)

Confirmed against `https://snap-split-my.vercel.app` after the `7c26f2f`
deployment: **12/12 PASS, 0 failed, 0 blocked, no observations.** Original
partial-claim regression reproduces RM 37.80; the synthetic RM 116 receipt
partial-claim regression shows RM 41.37 (matching the §36 evidence).
BUG-001, BUG-002, BUG-003 and UX-001 all accepted on production. Real-user
beta testing remains active (December 3–5, 2026).

## 38. Pre-publication security audit (Phase 9B final checkpoint)

### Gitleaks scan (v8.30.1, installed via Homebrew for this audit)

- **Git history scan** (`gitleaks git --redact`): 21 commits, ~1.14 MB
  scanned — **no leaks found**.
- **Working-tree scan** (`gitleaks dir --redact`, includes untracked files):
  2.45 MB scanned — **1 finding**: `.env.local` contains the Supabase
  **publishable** key (detected by the generic-api-key rule). Classified as
  a false positive for publication purposes: the file is gitignored and
  untracked, the value is the intentionally public publishable key (verified
  — no `sb_secret_` values anywhere in the file), and it will never be part
  of the public repository. No secret-shaped values were printed during the
  audit (redacted mode).
- **Remote reference verification**: local `main` and `origin/main` both at
  the checkpoint commit; no other branches or tags exist.

### Synthetic fixture access assessment

The room codes and fixture UUIDs documented in this file (`RZE3VY`, `MTFMPT`,
`QBJTMG` and the 8B/8C room UUIDs) were checked read-only against the
production REST API: unauthenticated queries for those rooms return empty
results — **row-level security hides their existence from outsiders**, so the
documented identifiers leak no information. `join_room` with a valid code is
the app's designed join mechanism; all documented rooms are completed
synthetic smoke fixtures whose ledgers are finalized, and joining one exposes
no financial data. Recommendation: the synthetic fixtures remain retained
pending the separately authorized cleanup recorded in the backlog.

### Repository housekeeping

`.gitignore` gained narrowly scoped rules for the eight local review
artifacts (`snapsplit-migrations-review.sql`, `snapsplit-phase4a-review.txt`,
`snapsplit-phase4d-review*.txt`, `snapsplit-phase4d-final-review.txt`,
`snapsplit-tests-review.sql`). All eight verified ignored; no legitimate
project files excluded. The artifacts remain on local disk, untracked.

### Public repository readiness

**SAFE TO MAKE PUBLIC** — no P0 findings. See `docs/PRIVACY_REVIEW.md` for
the full audit evidence (tracked-file scan, complete 441-blob history sweep,
environment config, security architecture, documentation privacy review).
Gitleaks supplements that audit: history and working tree both clean, with
the single `.env.local` publishable-key detection classified as expected.

__ilmu_status=$?
if [ "$__ilmu_status" -eq 0 ]; then pwd -P > '/var/folders/jy/_7fvh7416bjdsp8rc6cg9rpr0000gn/T/ilmu-d0e062df-9cda-4a75-873d-4de7253934ad-cwd'; fi
exit "$__ilmu_status"

## 39. Phase 9A (BUG-004) — intelligent receipt discount classification (ACCEPTED, 16/16)

### Reported issue

A Starbucks receipt with item-level promotions printed as negative lines
(`MSRBEV30%OFF −RM5.55`, `MSR SUM3 FRAP V-9 −RM10.50`) extracted as four
claimable items instead of two — negative promotional amounts became items
and required manual fix-up before publication.

### Root cause

The extraction prompt classified only positive receipt-level discounts into
`discountSen`; negative printed lines had no rule and fell through as items,
while `validateIntegerSen` rejected their negative values as INVALID without
a promotion-specific warning.

### Resolution (three-layer, frontend + Edge Function only)

1. **Prompt**: promotion lines are never items. Clearly item-attached
   promotions fold into that product's `lineTotalSen` (original
   `unitPriceSen` preserved); clearly bill-level promotions go to
   `discountSen` (positive magnitude); uncertain associations are never
   guessed — leader-resolution warnings instead. Payment/change lines
   always excluded.
2. **Validation (primary boundary)**: negative amounts in model output are
   NEVER auto-classified — a promotion-like name alone is insufficient
   evidence of bill-level scope. Every negative line becomes an UNRESOLVED
   adjustment: excluded from items, with an actionable warning naming the
   likely type; `discountSen` keeps only model-classified bill-level
   values. Normalization is idempotent (no negative lines in normalized
   drafts). Payment/change lines excluded by name.
3. **Editor**: informational discount visibility per item ("Item-level
   discount — original X · discount Y · discounted line Z · saved Y"),
   labelled "Line-price adjustment" when the association isn't
   name-confirmed. Authoritative discounted line totals preserved; unknown
   vs zero contract unchanged (null blocks publication until resolved).

### Owner acceptance — 16/16 PASS

Including: initial acceptance-review issues resolved (input synchronization
for derived values; promotion lines never auto-classified as bill-level
discounts without sufficient evidence; unresolved adjustments block
publication even when remaining values reconcile; no duplicate deductions;
idempotent normalization), service charge resolved by explicitly confirming
the correct amount, and end-to-end verification through the calculation and
locking workflow.

### Sandbox verification — AI extraction + bill locking (executed)

Synthetic sanitized Starbucks receipt scanned live via the sandbox Edge
Function → normalized JSON: 2 claimable items (Cocoa Mocha 1850/1295,
Apricot & Peach 1950/900), subtotal 2195 sen, tax 132 sen, rounding −2 sen,
total 2325 sen — exactly as expected. The published receipt was claimed by
two participants and locked through the authoritative workflow: final
shares **1372 sen (leader) and 953 sen (member)**, combined **2325 sen** —
zero financial discrepancy. Sandbox only; production Edge Function
unchanged.

### Automated coverage

`tests/scanReceiptDiscount.test.js` (19 tests): receipt without discounts,
single/multiple bill-level discounts, item-level fold, mixed scenarios,
signed rounding, refund/void as unresolved, unknown negatives, printed
subtotal before/after discount, payment/change exclusion, idempotency,
existing-discount preservation, unresolved-bypass prevention, manual-path
sanity. Suite total: **299 tests / 30 files, all PASS; lint clean; build
succeeds.** Production deployment of the updated Edge Function remains
pending owner approval.


## 40. Phase 9A (BUG-004.1/004.2) — sandbox acceptance + structured promotion contract (ACCEPTED, 12/12)

### Owner sandbox acceptance — 12/12 PASS

Covering: promotion capture via legacy negative rows and the structured
promotions array; item-level and bill-level routing; leader resolution
workflow (apply to item, bill-level discount, already included, leave
unresolved); duplicate deduction prevention; unknown-amount handling;
extracted subtotal preservation; missing-value derivation safeguards;
publication gating; and the Starbucks reproduction through publication and
locking.

### Structured promotion extraction contract (BUG-004.2)

The Gemini response schema gained a `promotions` array — `{name, amountSen
(integer|null, magnitude), scope ("item-level"|"bill-level"|"unknown"),
associatedItem (string|null), alreadyReflected ("yes"|"no"|"unknown")}` —
capturing every visible promotion separately from product items, even when
the association is uncertain. The validation layer routes each promotion
into the unresolvedAdjustments workflow: associations are suggestions, never
facts; dedup against legacy-row-sourced entries only (identical-name/amount
promotions-array entries are genuine separate promotions and are never
merged); responses without the array remain backward compatible.

### Leader resolution workflow

The editor renders an "Unresolved adjustments" panel listing each entry with
its magnitude and candidate items, offering: Apply to {item} (folds
line − magnitude, integer-sen, negative-net rejected), Bill-level discount
(adds to discountSen once), Already included (no deduction), Leave
unresolved (retains resolved: false, stays blocking). Each resolution
applies exactly once; resolved state survives edits; publication remains
blocked while unresolved entries exist (validateDraft returns
UNRESOLVED_ADJUSTMENTS with precedence over all other statuses on every
frontend publication path).

### Sandbox verification (executed)

Live sandbox scans confirmed: folded-item protection (discounted line totals
never recomputed from qty × original unit), unresolved-path preservation
(products keep printed totals; promos excluded with structured entries),
subtotal/total preservation, and the §39 Starbucks reproduction (published
receipt locked through the authoritative workflow: shares 1372 + 953 =
2325, RM 0.00 discrepancy).

### Automated coverage

`tests/promoContract.test.js` (14 tests): both Starbucks promotions captured
independently; both line totals missing; single/neither association;
legacy+array dedup without duplicate deduction; multiple identical-name
promotions never merged; already-discounted totals preserved; unknown
amounts; missing promotions with gross-vs-printed discrepancy (reconciliation
warning); subtotal preservation; normal receipts; manual entry; publication
gating; malformed promotion entries skipped. `tests/adjustmentResolution.test.jsx`
(7 tests): resolution workflow semantics. Suite total: **335 tests / 34
files, all PASS; lint clean; build succeeds.** Production Edge Function
deployment remains pending owner approval.


## 41. BUG-004.1/2 — production Edge Function deployment (v6, deployed)

**Deployed:** scan-receipt version 6 (previous v5, pre-BUG-004) to production
`idezeyakohljkardjyzwx` — source verified byte-identical to commit `ad6132c`
(download-and-diff parity). Rollback: redeploy from a `8d5ca91` checkout.
Pre-deploy verification: HEAD == ad6132c, clean tree, prod ref API-verified,
Vercel bundle references the same ref, secrets digests unchanged
(ALLOWED_ORIGINS/GEMINI_*), sandbox untouched (v12).

### Owner production acceptance — 10/10 PASS (December 3, 2026)

The owner executed all runtime checks from a real browser against production
v6, and **all ten checks passed**: (1) production website and room
creation/joining, (2) normal AI receipt scanning, (3) missing line-total and
unit-price handling, (4) promotion resolution and manual correction, (5)
original price and extracted subtotal preservation, (6) unresolved-adjustment
publication gating, (7) Starbucks reconciliation to 2325 sen, (8) receipt
publication and item claiming, (9) locked shares totaling 2325 sen, (10)
manual receipt entry and simulated settlement.

**Owner browser runtime testing succeeded despite the CLI-reported DNS
observation** — the hostname discrepancy remains unconfirmed as a genuine
DNS issue (likely a local-resolver artifact) and is NOT treated as grounds
for a support ticket. Should production connection errors ever appear in
real use, revisit the observation in §38/§31 first.

**BUG-004, BUG-004.1 and BUG-004.2 are resolved and production accepted.**
Documented limitations remain: Gemini extraction is nondeterministic;
promotion capture may be incomplete; leader review and manual correction
remain necessary; unresolved-adjustment publication gating is frontend
enforcement; controlled beta privacy restrictions (synthetic/redacted
receipts for AI scanning) are unchanged.

## 42. Phase 9C (UX-002) — unified calculation controls

**Scope:** frontend only — no database, RPC, Edge Function, AI prompt,
allocation, locking or payment changes. Files: `src/hooks/useReceiptDraft.js`,
`src/components/receipt/ReceiptEditor.jsx`, `src/utils/receiptEditor.js`,
plus test maintenance. Owner local acceptance: **21/21 PASS** (December 2026).
Production acceptance remains pending.

### Behavior delivered

- **Unified controls:** AI-scanned and manually entered receipts share the
  same receipt editor, calculation modes and override/restore actions.
- **Line-total modes:** automatic (qty × unit, integer sen) and manual
  override, per item, for both sources. Reconciling AI line totals load in
  automatic mode; discounted or mismatched line totals (qty × unit ≠ line)
  load in override mode — the extracted net total is authoritative and is
  never silently recalculated. Switching a discounted line to automatic
  requires explicit confirmation ("Recalculate anyway" / "Keep discount");
  a folded item's discount metadata is consumed only via that explicit
  action, keeping the reconciliation warning honest.
- **Unit price derivation:** explicit "Calculate unit price" action — exact
  integer-sen division only, never overwrites an existing price, hidden for
  non-divisible totals (guidance shown instead), derived values labelled
  "derived" and never misrepresented as original printed prices.
- **Subtotal and printed total:** AI drafts preserve the extracted subtotal
  as the reconciliation reference (independent of line-total modes); the
  printed total is never silently overwritten (use-calculated-total remains
  an explicit action).
- **Rates:** extracted tax/service amounts display their inferred effective
  percentages labelled approximate ("not a confirmed restaurant rate");
  switching to percentage-based calculation requires an explicit
  confirmation banner (the requested rate is captured and applied exactly
  on confirmation). Once activated, slider/preset movement recalculates
  normally. Unknown amounts remain unknown (no zero defaults).
- **Safeguards preserved:** integer-sen arithmetic, confirmation
  invalidation on every edit, reconciliation warnings, unresolved-adjustment
  publication gating (`UNRESOLVED_ADJUSTMENTS` precedence), promotion
  resolution workflow, no automatic publication.

### Implementation bugs caught and corrected during testing

1. **Stale rate on confirm:** the "Replace extracted amount" confirmation
   applied the stale rate prop (0%) instead of the leader's requested rate —
   the requested basis points are now captured in the confirmation state and
   applied exactly on confirm.
2. **Undefined-variable crash:** the rate-confirmation banner referenced an
   undefined `amountText`, crashing on render — replaced with formatting of
   the current amount.
3. **Derived-flag misrepresentation:** the Calculate-unit-price action's
   `unitPriceDerived` marker was cleared by the update logic, misrepresenting
   a derived price as a typed (original) one — the flag now survives.

### Intentional behavior change (baseline-test maintenance)

Two baseline tests previously expected AI items with qty × unit vs line
mismatches to auto-recalculate on a quantity change. Under UX-002 such
lines are authoritative (override mode) and preserved — the safer direction
the phase requires. Their expectations were updated accordingly; no
production safeguard was weakened.

### Automated coverage

`tests/unifiedControls.test.jsx` (10 tests, rendered editor): AI extracted
values preserved on load; opt-in auto line calculation; discount overwrite
confirmation (cancel and confirm paths); exact unit-price derivation;
non-divisible rejection; original prices never overwritten; approximate
inferred rates; explicit rate activation with confirmation; unknown-value
preservation; manual-entry defaults. Suite total: **345 tests / 35 files,
all PASS; lint clean; build succeeds.**
