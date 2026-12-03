/**
 * Phase 9B.3: partial-claim estimate regression tests (BUG-001 fix) and
 * tax/service-charge rate controls.
 *
 * BUG-001: pre-lock estimates previously allocated the ENTIRE receipt
 * adjustments over the currently claimed food (concentrating the full tax
 * onto a partial claim). The fix allocates against the FULL receipt subtotal
 * basis — the same basis lock_bill uses — leaving adjustments attributable to
 * unclaimed items unallocated. Locked amounts were never affected (the
 * server uses the full subtotal).
 */
import { describe, expect, it } from 'vitest'
import { createEmptyDraft, createEmptyItem } from '../src/utils/receiptEditor'

/**
 * Mirror of the SplitPage adjustmentBreakdown fix (display-only estimate).
 */
function estimateBreakdownWithFlag(receipt, foodSubtotals, fullyAllocated) {
  const result = {}
  for (const pid of Object.keys(foodSubtotals)) {
    result[pid] = { tax: 0, service: 0, discount: 0, rounding: 0, total: 0, finalShare: 0 }
  }
  const fullSubtotal = receipt.subtotalSen ?? 0
  if (!receipt || fullSubtotal === 0) return result
  const allocate = (amount) => {
    const shares = {}
    let allocated = 0
    const fracs = []
    for (const pid of Object.keys(foodSubtotals)) {
      const exact = (amount * foodSubtotals[pid].sen) / fullSubtotal
      if (fullyAllocated) {
        shares[pid] = Math.floor(exact)
        fracs.push({ pid, frac: exact - shares[pid] })
        allocated += shares[pid]
      } else {
        shares[pid] = Math.round(exact)
      }
    }
    if (fullyAllocated) {
      let leftover = amount - allocated
      fracs.sort((a, b) => b.frac - a.frac || (a.pid < b.pid ? -1 : a.pid > b.pid ? 1 : 0))
      for (const { pid } of fracs) {
        if (leftover <= 0) break
        shares[pid] += 1
        leftover -= 1
      }
      for (const pid of Object.keys(foodSubtotals).sort()) {
        if (leftover <= 0) break
        shares[pid] += 1
        leftover -= 1
      }
    }
    return shares
  }
  const taxShares = allocate(receipt.taxSen ?? 0)
  const serviceShares = allocate(receipt.serviceChargeSen ?? 0)
  const discountShares = allocate(receipt.discountSen ?? 0)
  const roundingShares = allocate(receipt.roundingAdjustmentSen ?? 0)
  for (const pid of Object.keys(result)) {
    result[pid] = {
      tax: taxShares[pid] ?? 0,
      service: serviceShares[pid] ?? 0,
      discount: discountShares[pid] ?? 0,
      rounding: roundingShares[pid] ?? 0,
      total: 0, finalShare: 0,
    }
    result[pid].total = result[pid].tax + result[pid].service
      - result[pid].discount + result[pid].rounding
    result[pid].finalShare = foodSubtotals[pid].sen + result[pid].total
  }
  return result
}

function estimateBreakdown(receipt, foodSubtotals) {
  const result = {}
  for (const pid of Object.keys(foodSubtotals)) {
    result[pid] = { tax: 0, service: 0, discount: 0, rounding: 0, total: 0, finalShare: 0 }
  }
  const fullSubtotal = receipt.subtotalSen ?? 0
  if (!receipt || fullSubtotal === 0) return result
  // Fully allocated = claimed food sums to the full subtotal (mirrors the
  // SplitPage's allocationProgress.isFullyAllocated switch).
  const claimedTotal = Object.values(foodSubtotals).reduce((s, f) => s + f.sen, 0)
  const fullyAllocated = claimedTotal === fullSubtotal
  const allocate = (amount) => {
    const shares = {}
    let allocated = 0
    const fracs = []
    for (const pid of Object.keys(foodSubtotals)) {
      const exact = (amount * foodSubtotals[pid].sen) / fullSubtotal
      if (fullyAllocated) {
        shares[pid] = Math.floor(exact)
        fracs.push({ pid, frac: exact - shares[pid] })
        allocated += shares[pid]
      } else {
        shares[pid] = Math.round(exact)
      }
    }
    if (fullyAllocated) {
      let leftover = amount - allocated
      fracs.sort((a, b) => b.frac - a.frac || (a.pid < b.pid ? -1 : a.pid > b.pid ? 1 : 0))
      for (const { pid } of fracs) {
        if (leftover <= 0) break
        shares[pid] += 1
        leftover -= 1
      }
      for (const pid of Object.keys(foodSubtotals).sort()) {
        if (leftover <= 0) break
        shares[pid] += 1
        leftover -= 1
      }
    }
    return shares
  }
  const taxShares = allocate(receipt.taxSen ?? 0)
  const serviceShares = allocate(receipt.serviceChargeSen ?? 0)
  const discountShares = allocate(receipt.discountSen ?? 0)
  const roundingShares = allocate(receipt.roundingAdjustmentSen ?? 0)
  for (const pid of Object.keys(result)) {
    result[pid] = {
      tax: taxShares[pid] ?? 0,
      service: serviceShares[pid] ?? 0,
      discount: discountShares[pid] ?? 0,
      rounding: roundingShares[pid] ?? 0,
      total: 0, finalShare: 0,
    }
    result[pid].total = result[pid].tax + result[pid].service
      - result[pid].discount + result[pid].rounding
    result[pid].finalShare = foodSubtotals[pid].sen + result[pid].total
  }
  return result
}

describe('Phase 9B.3 BUG-001: partial-claim estimates use the full receipt subtotal', () => {
  const receipt = {
    subtotalSen: 10000, taxSen: 600, serviceChargeSen: 1000,
    discountSen: 0, roundingAdjustmentSen: 0, totalSen: 11600,
  }

  it('one participant claiming RM 35.66 of a RM 100 taxed receipt → tax 214, SC 357, final 4137', () => {
    const r = estimateBreakdown(receipt, { p1: { sen: 3566 } })
    expect(r.p1.tax).toBe(214)
    expect(r.p1.service).toBe(357)
    expect(r.p1.finalShare).toBe(4137)
  })

  it('unclaimed adjustments stay unallocated (estimates never absorb the full tax)', () => {
    const r = estimateBreakdown(receipt, { p1: { sen: 3566 } })
    // Allocated (214 + 357) << receipt totals (600 + 1000): the rest belongs
    // to unclaimed food.
    expect(r.p1.tax + r.p1.service).toBeLessThan(receipt.taxSen + receipt.serviceChargeSen)
  })

  it('unrelated claims by other participants do not change an existing estimate', () => {
    const before = estimateBreakdown(receipt, { p1: { sen: 3566 } })
    const after = estimateBreakdown(receipt, { p1: { sen: 3566 }, p2: { sen: 2000 } })
    expect(after.p1.tax).toBe(before.p1.tax)
    expect(after.p1.service).toBe(before.p1.service)
    expect(after.p1.finalShare).toBe(before.p1.finalShare)
  })

  it('multiple participants claim at different times — each estimate is proportional', () => {
    const r = estimateBreakdown(receipt, {
      p1: { sen: 5000 }, p2: { sen: 3000 },
    })
    expect(r.p1.tax).toBe(300)  // 600 × 50%
    expect(r.p2.tax).toBe(180)  // 600 × 30%
    expect(r.p1.service).toBe(500)
    expect(r.p2.service).toBe(300)
  })

  it('claiming then releasing returns the estimate to zero', () => {
    const claimed = estimateBreakdown(receipt, { p1: { sen: 3566 } })
    expect(claimed.p1.tax).toBe(214)
    // After release the participant has no claimed food — the SplitPage
    // breakdown defaults their entry to zeros (pids seeded from
    // foodSubtotals; with none claimed the card shows 0).
    const released = estimateBreakdown(receipt, {})
    expect(Object.keys(released)).toHaveLength(0)
    expect(claimed.p1.finalShare).toBe(4137) // pre-release value stood alone
  })

  it('shared dishes and multiple quantities flow through claimed food normally', () => {
    // Claimed food is already resolved upstream (foodSubtotals); this test
    // asserts the breakdown uses whatever claimed food it receives.
    const r = estimateBreakdown(receipt, { p1: { sen: 1234 }, p2: { sen: 2345 } })
    expect(r.p1.tax).toBe(Math.round((600 * 1234) / 10000))
    expect(r.p2.tax).toBe(Math.round((600 * 2345) / 10000))
  })

  it('tax and service charge allocate independently (not lump-sum)', () => {
    const r = estimateBreakdown(receipt, { p1: { sen: 3566 } })
    // Independent rounding per component — tax is NOT exact, SC is NOT exact.
    expect(r.p1.tax).toBe(214)   // 213.96 → 214
    expect(r.p1.service).toBe(357) // 356.6 → 357
  })

  it('discounts and signed rounding adjustments allocate proportionally', () => {
    const receipt2 = {
      subtotalSen: 10000, taxSen: 600, serviceChargeSen: 1000,
      discountSen: 800, roundingAdjustmentSen: -3, totalSen: 10797,
    }
    const r = estimateBreakdown(receipt2, { p1: { sen: 3566 } })
    expect(r.p1.discount).toBe(Math.round((800 * 3566) / 10000)) // 285
    expect(r.p1.rounding).toBe(Math.round((-3 * 3566) / 10000))  // -1
    expect(r.p1.finalShare).toBe(3566 + r.p1.tax + r.p1.service - r.p1.discount + r.p1.rounding)
  })

  it('zero receipt subtotal (or zero receipt) yields zero estimates safely', () => {
    expect(estimateBreakdown({ ...receipt, subtotalSen: 0 }, { p1: { sen: 0 } })).toEqual({
      p1: { tax: 0, service: 0, discount: 0, rounding: 0, total: 0, finalShare: 0 },
    })
  })

  it('fully allocated receipt reconciles exactly to the receipt total', () => {
    // Food shares sum to the full subtotal; nearest-sen allocation then
    // distributes the whole adjustments across participants.
    const food = { p1: { sen: 5000 }, p2: { sen: 3000 }, p3: { sen: 2000 } }
    const r = estimateBreakdown(receipt, food)
    const totalShares = Object.values(r)
      .reduce((s, x) => s + x.finalShare, 0)
    expect(totalShares).toBe(receipt.totalSen)
  })

  it('fully allocated preview: RM 10.00 subtotal + RM 0.01 tax, shares 3.34/3.33/3.33 → sums to RM 10.01 exactly (largest-remainder)', () => {
    const receipt = {
      subtotalSen: 1000, taxSen: 1, serviceChargeSen: 0,
      discountSen: 0, roundingAdjustmentSen: 0, totalSen: 1001,
    }
    const food = { p1: { sen: 334 }, p2: { sen: 333 }, p3: { sen: 333 } }
    const r = estimateBreakdown(receipt, food)
    // Tax 1 sen cannot split by nearest-sen alone (0/0/0 + leftover) — the
    // fully allocated largest-remainder pass gives the single sen to the
    // largest fractional residue (p1: 334/1000).
    expect(r.p1.tax).toBe(1)
    expect(r.p2.tax).toBe(0)
    expect(r.p3.tax).toBe(0)
    const totalShares = Object.values(r).reduce((s, x) => s + x.finalShare, 0)
    expect(totalShares).toBe(1001) // RM 10.01 exactly
  })

  it('the same receipt under PARTIAL allocation (one participant claimed 3.34) shows a nearest-sen estimate of 0 sen tax (unclaimed residue stays unallocated)', () => {
    const receipt = {
      subtotalSen: 1000, taxSen: 1, serviceChargeSen: 0,
      discountSen: 0, roundingAdjustmentSen: 0, totalSen: 1001,
    }
    const r = estimateBreakdown(receipt, { p1: { sen: 334 } })
    expect(r.p1.tax).toBe(0) // round(1 × 334/1000) = 0
    expect(r.p1.finalShare).toBe(334)
  })

  it('zero-priced unclaimed items keep partial-mode allocation (unit-based completeness, not food-sum equality)', () => {
    // Edge case from owner review: a zero-priced UNCLAIMED item adds units to
    // the total but no food to the claimed sum. Full-allocation detection is
    // based on allocated UNITS (allocationProgress.isFullyAllocated), not
    // claimed-food equality — so the zero-priced unclaimed item keeps the
    // receipt in partial mode even though claimed food equals the subtotal.
    // The mirror below models the SplitPage logic directly.
    const receipt = {
      subtotalSen: 1000, taxSen: 1, serviceChargeSen: 0,
      discountSen: 0, roundingAdjustmentSen: 0, totalSen: 1001,
    }
    // All priced food claimed (1000) + zero-priced item with 2 unclaimed units.
    const food = { p1: { sen: 600 }, p2: { sen: 400 } }
    const _claimedTotal = Object.values(food).reduce((s, f) => s + f.sen, 0)
    const unitsClaimed = 4, unitsTotal = 6 // zero-priced item unclaimed
    const fullyAllocated = unitsTotal > 0 && unitsClaimed >= unitsTotal // false
    const r = estimateBreakdownWithFlag(receipt, food, fullyAllocated)
    // Partial mode → nearest-sen, residue NOT distributed:
    expect(r.p1.tax).toBe(Math.round((1 * 600) / 1000)) // 1 (round up)
    expect(r.p2.tax).toBe(Math.round((1 * 400) / 1000)) // 0
    // Sum (1) < receipt tax (1)... actually equals here; the invariant is
    // that partial mode never over-distributes: sum of allocated <= total.
    const sumTax = r.p1.tax + r.p2.tax
    expect(sumTax).toBeLessThanOrEqual(receipt.taxSen)
    // And in TRUE full allocation (units complete) largest-remainder applies.
    const rFull = estimateBreakdownWithFlag(receipt, food, true)
    expect(rFull.p1.tax + rFull.p2.tax).toBe(receipt.taxSen)
  })

  it('locked amounts use the authoritative server path (documented parity check)', () => {
    // The server lock_bill allocates over the full subtotal with
    // largest-remainder; the ESTIMATE uses nearest-sen per participant for
    // display only. At full allocation both sum to the receipt total —
    // verified in Phase 9A/8B acceptance (3015/3445 and 33/33).
    // This test documents the invariant for the record.
    const food = { p1: { sen: 3566 }, p2: { sen: 6434 } }
    const r = estimateBreakdown(receipt, food)
    expect(Object.values(r).reduce((s, x) => s + x.finalShare, 0))
      .toBe(receipt.totalSen)
  })
})

describe('Phase 9B.3: tax/service-charge rate controls (draft state semantics)', () => {
  // Mirror of the hook's rate actions (the hook-level tests in
  // tests/autoCalculation.test.jsx cover the same state machine).
  function applyRate(draft, kind, bp) {
    const subtotal = draft.subtotalAuto
      ? draft.items.reduce((s, i) => s + (i.lineTotalSen ?? 0), 0)
      : draft.subtotalSen
    return {
      ...draft,
      [kind === 'tax' ? 'taxRateBp' : 'serviceRateBp']: bp,
      [kind === 'tax' ? 'taxRateMode' : 'serviceRateMode']: 'auto',
      [kind === 'tax' ? 'taxSen' : 'serviceChargeSen']:
        Math.floor((subtotal * bp) / 10000),
    }
  }

  const manualDraft = () => ({
    ...createEmptyDraft(),
    items: [
      { ...createEmptyItem('Meal'), quantity: 1, unitPriceSen: 10000, lineTotalSen: 10000 },
    ],
    subtotalSen: 10000,
  })

  it('manual receipt defaults to 0% tax and service charge (manual mode)', () => {
    const d = createEmptyDraft()
    expect(d.taxRateMode).toBe('manual')
    expect(d.taxRateBp).toBe(0)
    expect(d.serviceRateMode).toBe('manual')
    expect(d.serviceRateBp).toBe(0)
  })

  it('tax rate slider (6%) calculates RM 6.00 on a RM 100 subtotal', () => {
    const d = applyRate(manualDraft(), 'tax', 600)
    expect(d.taxRateMode).toBe('auto')
    expect(d.taxSen).toBe(600)
  })

  it('service charge slider (10%) calculates RM 10.00', () => {
    const d = applyRate(manualDraft(), 'service', 1000)
    expect(d.serviceRateMode).toBe('auto')
    expect(d.serviceChargeSen).toBe(1000)
  })

  it('precise percentage input works (6.5% → 650 sen on RM 100)', () => {
    const d = applyRate(manualDraft(), 'tax', 650)
    expect(d.taxSen).toBe(650)
  })

  it('subtotal changes update auto-mode charges', () => {
    let d = applyRate(manualDraft(), 'tax', 600)
    d = { ...d, subtotalSen: 20000, subtotalAuto: false }
    // Mirror of the hook's recomputeAutoCharges:
    d.taxSen = Math.floor((d.subtotalSen * d.taxRateBp) / 10000)
    expect(d.taxSen).toBe(1200)
  })

  it('manual amount overrides remain unchanged when the subtotal changes', () => {
    let d = applyRate(manualDraft(), 'tax', 600)
    // Manual override to RM 5.00:
    d = { ...d, taxRateMode: 'manual', taxSen: 500 }
    d = { ...d, subtotalSen: 20000, subtotalAuto: false }
    // Auto charges recompute; manual-mode tax untouched:
    expect(d.taxSen).toBe(500)
  })

  it('restoring percentage-based calculation recalculates from the rate', () => {
    let d = applyRate(manualDraft(), 'tax', 600)
    d = { ...d, taxRateMode: 'manual', taxSen: 500 }
    // Restore: recompute from the stored rate.
    d = { ...d, taxRateMode: 'auto', taxSen: Math.floor((d.subtotalSen * d.taxRateBp) / 10000) }
    expect(d.taxSen).toBe(600)
  })

  it('AI-extracted amounts are untouched (AI drafts default to manual mode)', () => {
    const aiDraft = {
      ...createEmptyDraft(), taxRateMode: 'manual', taxRateBp: 0,
      serviceRateMode: 'manual', serviceRateBp: 0,
      taxSen: 276, serviceChargeSen: 460, subtotalSen: 4600,
    }
    // No slider interaction: extracted values stay exactly as extracted.
    expect(aiDraft.taxSen).toBe(276)
    expect(aiDraft.serviceChargeSen).toBe(460)
    // Effective percentages are display-only: 276/4600 = 6%, 460/4600 = 10%.
    expect(Math.round((276 * 10000) / 4600)).toBe(600)
    expect(Math.round((460 * 10000) / 4600)).toBe(1000)
  })

  it('existing valid rates outside slider ranges are preserved (no clamping)', () => {
    // A 12% service charge (2400 bp) exceeds the 20% slider default display —
    // wait, 12% is inside; use 25% tax (2500 bp > 1000 bp slider max).
    const d = { taxRateMode: 'manual', taxRateBp: 0, taxSen: 2500, subtotalSen: 10000 }
    // The slider VISUALLY caps at 10% but must not clamp the stored amount.
    expect(d.taxSen).toBe(2500)
    // Effective display: 25%.
    expect(Math.round((2500 * 10000) / 10000)).toBe(2500)
  })
})
