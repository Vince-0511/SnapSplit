# Phase 5B Fix: lock_bill per-component adjustment allocation

Owner-accepted correction to the bill-locking financial calculation
(sandbox `pwfbibzkmsjpgylrpmuu`). The committed migration
`00011_lock_bill.sql` is preserved unmodified in history; the corrected
function ships as forward migration `00013_lock_bill_per_component.sql`,
which also records the `snaptrap_json_sen` helper (previously applied to
the sandbox by direct SQL) in migration history.

## The three calculation bugs

**B1 — lump-sum adjustment distribution.** The original `lock_bill`
computed one combined adjustment total (tax + service − discount +
rounding) and distributed it as a single amount proportionally to each
participant's food subtotal, forcing any remainder into the "rounding"
component. This produced component values that did not correspond to any
real receipt component. The corrected function allocates **each component
independently** — floor + largest-remainder with participant-ID ascending
tie-break — so tax, service charge, discount, and rounding each sum
exactly to their receipt-level amounts.

**B2 — stale table aliases.** The allocation-weight expression referenced
`po.is_shared`, `po.quantity`, and `a.share_weight` outside their join
scope (inside the loop body they must come from the loop record), so every
lock attempt failed with SQLSTATE `42P01` ("missing FROM-clause entry for
table po") before any lock could succeed.

**B3 — jsonb_set silently dropping components.** Component results were
stored with two-element paths (`jsonb_set(adj, array[pid,'tax'], ...)`)
on an empty jsonb base. `jsonb_set` does not create intermediate objects,
so every write was a no-op and locks completed with food-only totals
(sum = subtotal, adjustments all zero). Fixed with flat composite keys
(`pid || ':tax'`) and flat reads (`adj ->> (pid || ':tax')`).

## Regression scenario (owner-exact, verified live on the sandbox)

Fresh synthetic room, one published receipt, two participants claiming
whole (exclusive) portions, member confirms, leader locks:

- Receipt: Food subtotal 4600 sen, Tax 276, Service charge 460,
  Discount 500, Rounding −1, Total 4835 sen
- Alice (leader) food share: 2600 sen; Bob (member): 2000 sen

Expected and observed lock result:

| Participant | Food | Tax | SC | Discount | Rounding | Final |
|---|---|---|---|---|---|---|
| Alice (leader) | 2600 | 156 | 260 | −283 | −1 | **2732** |
| Bob (member) | 2000 | 120 | 200 | −217 | 0 | **2103** |

Sum check: 2732 + 2103 = 4835 = receipt total. Locked via the REST RPC
path on room RZE3VY; no existing locked bills were modified.

## Client parity

`SplitPage.jsx`'s `adjustmentBreakdown` memo previously used the same
lump-sum pattern (remainder pushed into rounding) and was rewritten with
the identical per-component algorithm, so the pre-lock preview equals the
locked result. `tests/adjustmentAllocation.test.js` locks in the scenario
above, per-component sum conservation, signed rounding, and a three-way
split.

## Backlog note

`lock_bill`'s return payload still contains a legacy `adjustTotalSen`
field (null under the per-component model). Persisted amounts and the UI
are unaffected; left unchanged per owner instruction. Not a functional
issue — remove or repopulate in a future cleanup.
