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
