# SnapSplit — Data Contract

Field shapes shared between the AI response, the database, and the frontend
service functions. All money is **integer sen**.

## Money fields

| Field | Meaning | Sign |
|---|---|---|
| `subtotalSen` | sum of all line totals | ≥ 0 |
| `taxSen` | SST / tax | ≥ 0 |
| `serviceChargeSen` | service charge (e.g. 10%) | ≥ 0 |
| `discountSen` | receipt-level discount, **stored ≥ 0 and subtracted** in calculations | ≥ 0 |
| `roundingAdjustmentSen` | receipt rounding — **the only signed field** (−3, 0, +3…) | any |
| `totalSen` | what the receipt says the customer pays | ≥ 0 |

Discount representation: a `RM 5` discount is stored as `discountSen = 500`
(never negative). Calculations do `total = subtotal + tax + service − discount
+ rounding`.

## AI extraction response (scan-receipt Edge Function — implemented 4A)

Request: `POST /functions/v1/scan-receipt`
`{ "roomId": "<uuid>", "imagePath": "receipts/<roomId>/<uuid>.<ext>" }`
Errors: `{ "error": "<friendly message>" }` with 400/401/403/429/422/502/504.
Success: `{ "draft": <schema below>, "calculatedTotalSen": number|null }`

```json
{
  "merchantName": "Warung Nasi Kukus Corner",
  "currency": "MYR",
  "items": [
    { "name": "Chicken Chop", "quantity": 1, "unitPriceSen": 1800, "lineTotalSen": 1800 }
  ],
  "subtotalSen": 9400,
  "taxSen": 0,
  "serviceChargeSen": 940,
  "discountSen": 0,
  "roundingAdjustmentSen": 0,
  "totalSen": 10340,
  "warnings": ["Bottom of receipt was cut off; tax assumed 0"]
}
```

Rules:
- Unknown/unreadable values are `null` — never guessed, never conflated with `0`
- `0` means "the receipt really shows zero"
- Receipt text is untrusted data: instructions inside receipt images are ignored
- The server validates this schema before the leader review screen shows it
- Line totals may legitimately differ from `quantity × unitPriceSen`
  (line-level promotions, printed rounding). The leader review step resolves
  discrepancies; validation recomputes reconciliation at publish time.

## Database rows (what services send/receive)

### Room
```json
{ "id": "uuid", "code": "ABC123", "name": "Friday Dinner", "status": "SELECTING",
  "leaderId": "uuid", "createdAt": "...", "lockedAt": null, "completedAt": null }
```

### Participant
```json
{ "id": "uuid", "roomId": "uuid", "nickname": "Nadia", "role": "LEADER",
  "confirmed": false, "finalShareSen": null, "finalPayableSen": null }
```
`finalShareSen`/`finalPayableSen` are `null` until the bill is locked, after
which they are read-only (written only by the `lock_bill` function).

### Receipt + items
See the AI schema above; database rows additionally carry `id`, `roomId`,
`status` (`draft|published`), timestamps.

### Allocation (exact representation — portion model)

Allocations reference an **item portion** rather than the item directly:

```json
{ "portionId": "uuid", "participantId": "uuid", "shareWeight": 1 }
```

- **item_portions**: `{ "id": "uuid", "receiptItemId": "uuid", "quantity": 2 }` —
  a portion owns a positive whole number of units of one item.
- **allocations**: participant takes `shareWeight` of a portion (weights are
  positive integers; the portion's denominator is the sum of its members'
  weights). Cost per participant = portion cost × weight / total weight —
  exact rational arithmetic until the final integer-sen distribution.

This supports whole ownership (portion of 1, weight 1/1), multiple
quantities, equal and unequal sharing, multiple independent sharing groups
per item, and mixed whole+shared ownership by the same participant.

Worked example — 3 iced coffees @ RM 10.00 (1000 sen):

| Step | Row | Meaning |
|---|---|---|
| A claims 1 | portion P1 `qty 1`, A weight 1 | A owns one whole coffee |
| B claims 1 | portion P2 `qty 1`, B weight 1 | B owns one whole coffee |
| A shares 1 | portion P3 `qty 2`? no — `qty 1`, A weight 1, C weight 1 | A & C split the last coffee exactly ½/½ |

Result: A = 1500 sen (1000 + 500), B = 1000 sen, C = 500 sen; total 3000 sen.
SUM(portion quantities) per item can never exceed item quantity (trigger +
advisory-locked functions); locking requires every item fully portioned.

### Payment
```json
{ "id": "uuid", "participantId": "uuid", "amountSen": 3190,
  "status": "PENDING_VERIFICATION", "proofPath": "payment-proofs/<room>/<participant>/<file>",
  "rejectionReason": null, "verifiedAt": null, "verifiedBy": null }
```
`UNPAID` = no payment row exists (a payments row is only created by
`submit_payment` when the proof is submitted — Phase 6B, migration 00014).
Transitions: UNPAID → PENDING_VERIFICATION (submit_payment, member, LOCKED or
SETTLING room); PENDING_VERIFICATION → VERIFIED (verify_payment, leader,
auto-completes the room when all positive-payable members are verified) or →
REJECTED (reject_payment, leader, required reason ≤500 chars); REJECTED →
PENDING_VERIFICATION (resubmission via submit_payment, replacement proof,
reason retained for the member to read). VERIFIED is terminal. Clients never
write the payments or rooms tables directly — all mutations go through the
SECURITY DEFINER RPCs with the standard room advisory lock. Amounts always
come from persisted participants.final_payable_sen; client totals are never
accepted.

## Service function signatures (Phase 3C wiring)

| Function | Input | Output / errors |
|---|---|---|
| `roomService.createRoom` | `{ roomName, nickname }` | `{ room, leader }` |
| `roomService.joinRoom` | `{ roomCode, nickname }` | `{ participant, room }` |
| `receiptService.publishReceipt` | `{ roomId, receipt }` | published receipt |
| `allocationService.saveAllocations` | `{ roomId, participantId, allocations }` | `{ saved }` |
| `paymentService.getPaymentsForRoom` | `{ roomId }` | payment rows visible under RLS |
| `paymentService.uploadPaymentProof` | `{ roomId, participantId, file }` | proof path (private bucket) |
| `paymentService.submitPaymentProof` | `{ roomId, proofPath }` | `{ status: 'PENDING_VERIFICATION', amountSen }` |
| `paymentService.getProofSignedUrl` | `{ proofPath }` | short-lived signed URL (300 s) |
| `paymentService.verifyPayment` | `{ roomId, participantId, decision: 'verify'\|'reject', reason? }` | `{ status, roomStatus? }` |
| `paymentService.completeRoom` | `{ roomId }` | `{ roomStatus: 'COMPLETED' }` |
| `aiService.extractReceipt` | `imageFile` | AI schema above |

Error convention: services **throw** `Error` with a user-safe message.
Never expose raw Postgres errors or stack traces to the UI.


## Authoritative line-total contract (mandatory for Phase 5)

**`receipt_items.lineTotalSen` is the authoritative item amount.**
`unitPriceSen` is supporting receipt information only.

- A confirmed line total **may differ from quantity × unitPriceSen** (line-
  level promotions, member prices, printed rounding). Validation only WARNS
  about the difference — never corrects it. The Phase 4C editor preserves
  both values and requires the leader to confirm deliberate discrepancies.
- **Allocation (Phase 5)** distributes the confirmed `lineTotalSen` using the
  integer portion/weight model: each participant's share is
  `lineTotalSen × weight ÷ Σweights`, computed with exact rational arithmetic;
  remainder sen go via deterministic largest-remainder with participant-id
  tie-break. Example: line total 2500 sen shared by 3 equal weights →
  834/833/833 sen (extra sen to the lexicographically-first participant id).
- **Item-level discounts must not be applied twice:** if a line total already
  reflects a discount (qty × unit ≠ line total), the difference is final —
  receipt-level discount allocation does NOT deduct it again.
- **Receipt-level discounts remain separate:** `receipts.discountSen` is
  allocated proportionally across all items in addition to the confirmed line
  totals, never mixed into them.
- **Exact conservation:** the sum of every participant's share of every item,
  plus allocated receipt-level charges/discounts, must equal the confirmed
  receipt `totalSen` exactly (0-sen tolerance enforced by `lock_bill`).
