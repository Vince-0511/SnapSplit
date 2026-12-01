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
