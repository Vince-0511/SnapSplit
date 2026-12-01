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
