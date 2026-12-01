# SnapSplit — Database Reference (rev 3, post-correction audit)

Beginner guide to the SnapSplit database. Full SQL lives in
`supabase/migrations/` — this document explains the *why*.

> ⚠️ **Status: prepared, NOT yet executed or tested.** Docker is unavailable,
> so these migrations are unverified until Phase 3B validates them.

## Migration execution order

| # | File | Contents |
|---|---|---|
| 1 | `00001_core_tables.sql` | enums, 7 tables, financial revision counter, confirmation invalidation + revision-bump triggers, portion conservation, leader integrity, payment same-room validation |
| 2 | `00002_rls_policies.sql` | auth helpers, SELECT-only RLS policies, RPC-only privilege revocation, locked-room guard triggers (parent-resolved) |
| 3 | `00003_room_functions.sql` | `create_room` (CSPRNG), `join_room`, `claim_item`, `share_item`, `join_share`, `release_share`, `confirm_allocations` + deferred contracts |
| 4 | `00004_storage.sql` | 3 private buckets + hardened storage policies |

Prepared tests: `supabase/tests/01_schema_constraints.sql` (executable),
`supabase/tests/02_rls_and_rpc.sql` (executable), `supabase/tests/02b_concurrency.sql`
(two-session script).

## Key mechanisms (rev 3)

- **RPC-only mutations (C03):** client roles have SELECT-only grants on all
  application tables; every INSERT/UPDATE/DELETE goes through SECURITY
  DEFINER RPCs that take the room advisory lock first.
- **Financial revision (C15):** `rooms.financial_revision` increments on any
  receipt/portion/allocation/participant-join change; `confirm_allocations`
  records the revision confirmed, so stale confirmations are detectable.
- **Confirmation invalidation (C01):** table/operation-specific room
  resolution; covers INSERT/UPDATE/DELETE and participant joining.
- **Portion conservation (C02):** proposed-total includes NEW row quantity,
  excludes previous version on UPDATE; item quantity cannot drop below
  reserved portions.
- **Leader integrity (C10):** `rooms.leader_id` must be a same-room LEADER.
- **Payments (C04):** one canonical record per (room, participant); created
  UNPAID by `lock_bill` (deferred); submission UNPAID/REJECTED →
  PENDING_VERIFICATION; leader-only verify/reject; no client writes.
- **Sharing is self-service (C11):** `share_item` creates a shared portion
  with the caller as first member; others `join_share` themselves (explicit
  acceptance). No one modifies another participant's allocation.
- **Release (C12):** emptied portions are deleted atomically, restoring
  capacity.
- **Locked-room guards (C05):** parent-resolved room lookup (works for
  INSERT too), old+new path checks block reparenting; storage-side receipt
  image protection (C13/C14) and QR frozen after COMPLETED.
- **Safe UUID paths (C14):** malformed storage path segments deny access
  without raising errors.

## Worked allocation example (3 iced coffees @ 1000 sen)

A claims 1 (P1) → B claims 1 (P2) → A shares 1 (P3: A weight 1, C joins
themselves weight 1) → **A 1500, B 1000, C 500 = 3000 ✓** — exact, no
floating point, double-count-free.

## Security test matrix

See `supabase/tests/02_rls_and_rpc.sql` (S01–S14 executable; S15–S18
storage scenarios marked SKIPPED until a running stack) and
`02b_concurrency.sql` (two-session race tests).
