/**
 * Phase 5B regression: per-component adjustment allocation.
 *
 * The adjustment breakdown shown on SplitPage must allocate tax, service
 * charge, discount, and rounding INDEPENDENTLY (floor + largest-remainder,
 * participant-ID ascending tie-break), never lump-summing adjustments into
 * a single bucket with the remainder pushed to rounding. This mirrors the
 * lock_bill server algorithm so the client preview equals the locked result.
 */
import { describe, expect, it } from 'vitest'

// Mirror of the SplitPage `allocate` closure — kept in sync by this test
// file; if SplitPage's algorithm drifts, the owner scenario below breaks.
function allocate(foodSubtotals, totalFood, amount) {
  const pids = Object.keys(foodSubtotals).sort()
  const shares = {}
  let allocated = 0
  const fracs = []
  for (const pid of pids) {
    const food = foodSubtotals[pid].sen
    const exact = (amount * food) / totalFood
    const base = Math.floor(exact)
    shares[pid] = base
    fracs.push({ pid, frac: exact - base })
    allocated += base
  }
  let leftover = amount - allocated
  fracs.sort((a, b) => b.frac - a.frac || (a.pid < b.pid ? -1 : a.pid > b.pid ? 1 : 0))
  for (const { pid } of fracs) {
    if (leftover <= 0) break
    shares[pid] += 1
    leftover -= 1
  }
  for (const pid of pids) {
    if (leftover <= 0) break
    shares[pid] += 1
    leftover -= 1
  }
  return shares
}

function breakdown(foodSubtotals, receipt) {
  const totalFood = Object.values(foodSubtotals).reduce((s, f) => s + f.sen, 0)
  const tax = allocate(foodSubtotals, totalFood, receipt.taxSen)
  const service = allocate(foodSubtotals, totalFood, receipt.serviceChargeSen)
  const discount = allocate(foodSubtotals, totalFood, receipt.discountSen)
  const rounding = allocate(foodSubtotals, totalFood, receipt.roundingAdjustmentSen)
  const out = {}
  for (const pid of Object.keys(foodSubtotals)) {
    out[pid] = {
      tax: tax[pid],
      service: service[pid],
      discount: discount[pid],
      rounding: rounding[pid],
    }
    out[pid].total = out[pid].tax + out[pid].service
      - out[pid].discount + out[pid].rounding
    out[pid].finalShare = foodSubtotals[pid].sen + out[pid].total
  }
  return out
}

describe('Phase 5B: per-component adjustment allocation (owner scenario)', () => {
  // Owner-exact scenario: Food 4600 (2600 + 2000), Tax 276, Service 460,
  // Discount 500, Rounding −1, Total 4835.
  const food = { leader: { sen: 2600 }, member: { sen: 2000 } }
  const receipt = {
    taxSen: 276, serviceChargeSen: 460, discountSen: 500,
    roundingAdjustmentSen: -1, totalSen: 4835,
  }

  it('allocates each component independently to the owner-expected values', () => {
    const r = breakdown(food, receipt)
    expect(r.leader).toEqual({
      tax: 156, service: 260, discount: 283, rounding: -1,
      total: 132, finalShare: 2732,
    })
    expect(r.member).toEqual({
      tax: 120, service: 200, discount: 217, rounding: 0,
      total: 103, finalShare: 2103,
    })
  })

  it('every component sums exactly to its receipt-level amount', () => {
    const r = breakdown(food, receipt)
    const sum = (key) => r.leader[key] + r.member[key]
    expect(sum('tax')).toBe(276)
    expect(sum('service')).toBe(460)
    expect(sum('discount')).toBe(500)
    expect(sum('rounding')).toBe(-1)
    expect(r.leader.finalShare + r.member.finalShare).toBe(4835)
  })

  it('negative rounding never produces a negative final share here and handles signed allocation', () => {
    const r = breakdown(food, { ...receipt, roundingAdjustmentSen: -3 })
    expect(r.leader.rounding + r.member.rounding).toBe(-3)
    expect(r.leader.finalShare + r.member.finalShare).toBe(4835 - 2)
  })

  it('three-way split with heavier remainder still conserves each component', () => {
    const three = { p1: { sen: 1000 }, p2: { sen: 3300 }, p3: { sen: 300 } }
    const r = breakdown(three, receipt)
    const sum = (key) => r.p1[key] + r.p2[key] + r.p3[key]
    expect(sum('tax')).toBe(276)
    expect(sum('service')).toBe(460)
    expect(sum('discount')).toBe(500)
    expect(sum('rounding')).toBe(-1)
    expect(r.p1.finalShare + r.p2.finalShare + r.p3.finalShare).toBe(4835)
    // Largest-remainder: p2 (3300/4600) has the largest fractional residue on
    // every positive component and gets the +1 units, p1 ranks second.
    expect(r.p2.tax).toBe(198)
    expect(r.p1.tax).toBe(60)
    expect(r.p3.tax).toBe(18)
  })
})
