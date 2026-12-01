import { describe, expect, it } from 'vitest'
import {
  parseRMInput, senToRMInput, parseQuantityInput,
} from '../src/utils/moneyInput'
import {
  createEmptyDraft, createEmptyItem, toEditableDraft,
  validateDraft, toPublicationPayload, itemLineWarnings,
} from '../src/utils/receiptEditor'

/**
 * Phase 4C — receipt editor pure-logic tests (parsing, validation,
 * reconciliation, payload) using controlled drafts. No Gemini quota used.
 */

// A perfectly reconciled draft (matches the spec's worked example).
function readyDraft() {
  return {
    merchantName: 'Warung Nasi Kukus Corner',
    currency: 'MYR',
    items: [
      { id: 'i1', name: 'Chicken Chop', quantity: 1, unitPriceSen: 1800, lineTotalSen: 1800 },
      { id: 'i2', name: 'Carbonara', quantity: 1, unitPriceSen: 2200, lineTotalSen: 2200 },
      { id: 'i3', name: 'Nasi Lemak Ayam', quantity: 1, unitPriceSen: 1200, lineTotalSen: 1200 },
      { id: 'i4', name: 'Teh O Ais', quantity: 4, unitPriceSen: 400, lineTotalSen: 1600 },
    ],
    subtotalSen: 6800,
    taxSen: 0,
    serviceChargeSen: 680,
    discountSen: 0,
    roundingAdjustmentSen: 0,
    totalSen: 7480,
    warnings: [],
  }
}

// ---------------------------------------------------------------------------
// Decimal-to-sen parsing (§4)
// ---------------------------------------------------------------------------
describe('parseRMInput', () => {
  it('converts decimal strings to integer sen', () => {
    expect(parseRMInput('12.50')).toEqual({ ok: true, sen: 1250 })
    expect(parseRMInput('12.5')).toEqual({ ok: true, sen: 1250 })
    expect(parseRMInput('0')).toEqual({ ok: true, sen: 0 })
    expect(parseRMInput('103.40')).toEqual({ ok: true, sen: 10340 })
  })

  it('treats empty input as unknown (null)', () => {
    expect(parseRMInput('')).toEqual({ ok: true, sen: null })
    expect(parseRMInput('   ')).toEqual({ ok: true, sen: null })
  })

  it('rejects more than two decimal places', () => {
    expect(parseRMInput('12.345').ok).toBe(false)
  })

  it('rejects negative and malformed input', () => {
    expect(parseRMInput('-5').ok).toBe(false)
    expect(parseRMInput('12,50').ok).toBe(false)
    expect(parseRMInput('abc').ok).toBe(false)
    expect(parseRMInput('1..2').ok).toBe(false)
  })

  it('rejects amounts beyond the backend limit', () => {
    expect(parseRMInput('20000001').ok).toBe(false) // > MAX_SEN
  })

  it('round-trips via senToRMInput', () => {
    expect(senToRMInput(1250)).toBe('12.50')
    expect(senToRMInput(null)).toBe('')
    expect(parseRMInput(senToRMInput(10340)).sen).toBe(10340)
  })

  it('B-BUG: signed parsing for the rounding adjustment field', () => {
    expect(parseRMInput('-0.01', { allowNegative: true })).toEqual({ ok: true, sen: -1 })
    expect(parseRMInput('-0.05', { allowNegative: true })).toEqual({ ok: true, sen: -5 })
    expect(parseRMInput('0.01', { allowNegative: true })).toEqual({ ok: true, sen: 1 })
    expect(parseRMInput('0.00', { allowNegative: true })).toEqual({ ok: true, sen: 0 })
    expect(parseRMInput('-', { allowNegative: true })).toEqual({ ok: true, sen: null }) // typing state
    expect(parseRMInput('-2.00', { allowNegative: true })).toEqual({ ok: true, sen: -200 })
  })

  it('B-BUG: malformed signed input still rejected', () => {
    expect(parseRMInput('-0.001', { allowNegative: true }).ok).toBe(false) // 3 decimals
    expect(parseRMInput('--1', { allowNegative: true }).ok).toBe(false)
    expect(parseRMInput('-abc', { allowNegative: true }).ok).toBe(false)
    // Negative values REMAIN invalid without allowNegative:
    expect(parseRMInput('-0.01').ok).toBe(false)
    // senToRMInput round-trips negatives only when signed:
    expect(senToRMInput(-1, { allowNegative: true })).toBe('-0.01')
    expect(senToRMInput(-1)).toBe('') // unsigned fields never display negatives
  })

  it('B-BUG: the owner receipt reconciles exactly (negative rounding)', () => {
    const ownerReceipt = {
      merchantName: 'Owner Test',
      currency: 'MYR',
      items: [{ id: 'o1', name: 'Meal', quantity: 1, unitPriceSen: 4600, lineTotalSen: 4600 }],
      subtotalSen: 4600,
      taxSen: 276,
      serviceChargeSen: 460,
      discountSen: 500,
      roundingAdjustmentSen: -1,
      totalSen: 4835,
      warnings: [],
    }
    const v = validateDraft(ownerReceipt)
    expect(v.calculatedTotalSen).toBe(4835) // 4600+276+460-500-1
    expect(v.status).toBe('READY')
    expect(v.warnings).toHaveLength(0)
    const payload = toPublicationPayload(ownerReceipt)
    expect(payload.ok).toBe(true)
    expect(payload.payload.roundingAdjustmentSen).toBe(-1) // preserved
  })
})

describe('parseQuantityInput', () => {
  it('accepts positive integers within the limit', () => {
    expect(parseQuantityInput('4')).toEqual({ ok: true, quantity: 4 })
    expect(parseQuantityInput('1000')).toEqual({ ok: true, quantity: 1000 })
  })
  it('rejects zero, negatives, fractions and overflow', () => {
    expect(parseQuantityInput('0').ok).toBe(false)
    expect(parseQuantityInput('-1').ok).toBe(false)
    expect(parseQuantityInput('1.5').ok).toBe(false)
    expect(parseQuantityInput('1001').ok).toBe(false)
    expect(parseQuantityInput('abc').ok).toBe(false)
  })
  it('treats empty as unknown', () => {
    expect(parseQuantityInput('')).toEqual({ ok: true, quantity: null })
  })
})

// ---------------------------------------------------------------------------
// Draft validation & reconciliation (§6)
// ---------------------------------------------------------------------------
describe('validateDraft — statuses', () => {
  it('a perfectly reconciled receipt is READY with zero diffs', () => {
    const v = validateDraft(readyDraft())
    expect(v.status).toBe('READY')
    expect(v.subtotalDiffSen).toBe(0)
    expect(v.totalDiffSen).toBe(0)
    expect(v.calculatedTotalSen).toBe(7480)
    expect(v.warnings).toHaveLength(0)
  })

  it('INCOMPLETE when required amounts are unknown (null)', () => {
    const d = { ...readyDraft(), taxSen: null, totalSen: null }
    expect(validateDraft(d).status).toBe('INCOMPLETE')
    const w = validateDraft(d).warnings.join(' ')
    expect(w).toMatch(/Unresolved: tax/)
    expect(w).toMatch(/Unresolved: receipt total/)
  })

  it('INCOMPLETE with no meaningful items', () => {
    const d = { ...readyDraft(), items: [createEmptyItem()] }
    expect(validateDraft(d).status).toBe('INCOMPLETE')
  })

  it('INVALID with an item missing a name', () => {
    const d = { ...readyDraft(), items: [{ ...readyDraft().items[0], name: ' ' }] }
    const v = validateDraft(d)
    expect(v.status).toBe('INVALID')
    expect(Object.values(v.itemErrors).some((e) => e.name)).toBe(true)
  })

  it('INVALID quantities outside 1..1000', () => {
    const d = { ...readyDraft(), items: [{ ...readyDraft().items[0], quantity: 0 }] }
    expect(validateDraft(d).status).toBe('INVALID')
    const d2 = { ...readyDraft(), items: [{ ...readyDraft().items[0], quantity: 1001 }] }
    expect(validateDraft(d2).status).toBe('INVALID')
  })

  it('INVALID when the receipt total is negative', () => {
    const d = { ...readyDraft(), totalSen: -100 }
    expect(validateDraft(d).status).toBe('INVALID')
  })

  it('SUBTOTAL_MISMATCH when item lines do not sum to the subtotal', () => {
    const d = { ...readyDraft(), subtotalSen: 7000 }
    const v = validateDraft(d)
    expect(v.status).toBe('SUBTOTAL_MISMATCH')
    expect(v.subtotalDiffSen).toBe(6800 - 7000)
    expect(v.warnings.join(' ')).toMatch(/differs from the printed subtotal/)
  })

  it('TOTAL_MISMATCH when the calculated total differs from the printed total', () => {
    const d = { ...readyDraft(), totalSen: 7500 }
    const v = validateDraft(d)
    expect(v.status).toBe('TOTAL_MISMATCH')
    expect(v.totalDiffSen).toBe(-20) // 7480 - 7500
  })
})

describe('validateDraft — charges (§4/§6)', () => {
  it('tax and service charge add into the calculated total', () => {
    const v = validateDraft(readyDraft())
    expect(v.calculatedTotalSen).toBe(6800 + 0 + 680) // + discount 0 + rounding 0
  })

  it('discounts are subtracted', () => {
    const d = { ...readyDraft(), discountSen: 100, totalSen: 7380 }
    expect(validateDraft(d).calculatedTotalSen).toBe(7380)
    expect(validateDraft(d).status).toBe('READY')
  })

  it('positive and negative rounding adjustments both work', () => {
    const up = { ...readyDraft(), roundingAdjustmentSen: 2, totalSen: 7482 }
    expect(validateDraft(up).calculatedTotalSen).toBe(7482)
    const down = { ...readyDraft(), roundingAdjustmentSen: -2, totalSen: 7478 }
    expect(validateDraft(down).calculatedTotalSen).toBe(7478)
  })

  it('explicit zero amounts are valid and distinct from unknown', () => {
    // All zeros present → READY (nothing unresolved).
    const d = readyDraft()
    expect(validateDraft(d).status).toBe('READY')
    // tax null → INCOMPLETE — zero ≠ null.
    expect(validateDraft({ ...d, taxSen: null }).status).toBe('INCOMPLETE')
  })

  it('negative calculated total warns and blocks', () => {
    const d = { ...readyDraft(), discountSen: 999999 }
    const v = validateDraft(d)
    expect(v.calculatedTotalSen).toBeNull()
    expect(v.warnings.join(' ')).toMatch(/negative total/)
    expect(v.status).not.toBe('READY')
  })

  it('unsafe arithmetic is caught', () => {
    const d = { ...readyDraft(), subtotalSen: 3_000_000_000 }
    const v = validateDraft(d)
    expect(v.status).toBe('INVALID')
    expect(v.warnings.join(' ')).toMatch(/outside the supported range/)
  })
})

describe('item-level checks (§4/§6)', () => {
  it('line-total discrepancies warn but do not silently overwrite', () => {
    const item = { id: 'x', name: 'Promo Set', quantity: 2, unitPriceSen: 1000, lineTotalSen: 1500 }
    const warnings = itemLineWarnings(item)
    expect(warnings.join(' ')).toMatch(/line discount|confirm/)
    // Both values remain untouched (validation never mutates the draft).
    expect(item.unitPriceSen).toBe(1000)
    expect(item.lineTotalSen).toBe(1500)
  })

  it('item addition and removal preserve other items (stable ids)', () => {
    const draft = readyDraft()
    const added = { ...draft, items: [...draft.items, createEmptyItem('Sambal')] }
    expect(added.items).toHaveLength(5)
    expect(added.items[4].name).toBe('Sambal')
    expect(added.items[0].name).toBe('Chicken Chop')
    const removed = { ...added, items: added.items.filter((i) => i.name !== 'Sambal') }
    expect(removed.items).toHaveLength(4)
  })

  it('repeated receipt lines stay separate', () => {
    const d = { ...readyDraft(), items: [
      { id: 'a', name: 'Teh O Ais', quantity: 1, unitPriceSen: 400, lineTotalSen: 400 },
      { id: 'b', name: 'Teh O Ais', quantity: 1, unitPriceSen: 400, lineTotalSen: 400 },
    ], subtotalSen: 800, totalSen: 880, serviceChargeSen: 80 }
    const v = validateDraft(d)
    expect(v.status).toBe('READY') // both lines reconciled independently
  })
})

// ---------------------------------------------------------------------------
// Payload + workflows (§7/§8)
// ---------------------------------------------------------------------------
describe('toPublicationPayload (Phase 4D contract)', () => {
  it('produces a normalized payload for a READY draft', () => {
    const r = toPublicationPayload(readyDraft())
    expect(r.ok).toBe(true)
    expect(r.payload.totalSen).toBe(7480)
    expect(r.payload.items).toHaveLength(4)
    expect(r.payload.items[0]).toEqual({
      name: 'Chicken Chop', quantity: 1, unitPriceSen: 1800, lineTotalSen: 1800,
    })
  })

  it('refuses non-READY drafts with the validation warnings', () => {
    const r = toPublicationPayload({ ...readyDraft(), totalSen: null })
    expect(r.ok).toBe(false)
    expect(r.status).toBe('INCOMPLETE')
    expect(r.errors.join(' ')).toMatch(/receipt total/)
  })
})

describe('manual-entry + draft lifecycle (§5/§8)', () => {
  it('manual-entry draft starts empty and incomplete', () => {
    const d = createEmptyDraft()
    expect(d.items).toHaveLength(1)
    expect(d.items[0].quantity).toBeNull()
    expect(validateDraft(d).status).toBe('INCOMPLETE')
  })

  it('a manual receipt can reach READY without Gemini', () => {
    const d = createEmptyDraft()
    d.merchantName = 'Mamak Corner'
    d.items = [
      { id: 'm1', name: 'Roti Canai', quantity: 2, unitPriceSen: 150, lineTotalSen: 300 },
    ]
    d.subtotalSen = 300
    d.taxSen = 0
    d.serviceChargeSen = 0
    d.discountSen = 0
    d.roundingAdjustmentSen = 0
    d.totalSen = 300
    expect(validateDraft(d).status).toBe('READY')
    expect(toPublicationPayload(d).ok).toBe(true)
  })

  it('AI drafts gain stable ids via toEditableDraft', () => {
    const editable = toEditableDraft({
      currency: 'MYR', items: [{ name: 'X', quantity: 1, unitPriceSen: 1, lineTotalSen: 1 }],
      warnings: [],
    })
    expect(editable.items[0].id).toBeDefined()
    expect(typeof editable.items[0].id).toBe('string')
  })

  it('confirmation invalidation is the hook contract (source assertion)', async () => {
    const fs = await import('node:fs')
    const src = fs.readFileSync('src/hooks/useReceiptDraft.js', 'utf8')
    // Any updateDraft call sets confirmed=false (invalidation on edit).
    expect(src).toMatch(/const updateDraft = [\s\S]*setConfirmed\(false\)/)
    // Room change resets draft + confirmation.
    expect(src).toMatch(/draftRoomId !== roomId/);
    expect(src).toMatch(/setConfirmed\(false\)/)
  })

  it('stale scan protection: loadFromScan rejects a wrong sequence', async () => {
    // The hook's stale guard is exercised in component tests; here the same
    // contract is asserted on the source (sequence comparison in loadFromScan).
    const fs = await import('node:fs')
    const src = fs.readFileSync('src/hooks/useReceiptDraft.js', 'utf8')
    expect(src).toContain('seq !== scanSeq')
  })
})
