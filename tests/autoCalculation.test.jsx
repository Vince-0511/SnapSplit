/**
 * Phase 9A: manual receipt entry auto-calculation.
 *
 * Covers: automatic quantity × unit price, updating inputs, manual override
 * and return-to-auto, adding/removing items, automatic subtotal, tax/service/
 * discount/signed-rounding expected total, unknown-vs-zero handling,
 * AI-extracted value preservation, printed-total population via "Use
 * calculated total", reconciliation mismatch detection, and confirmation
 * invalidation after edits. Pure hook + utility level — UI integration is
 * covered by receiptPageBehaviour/receiptEditorComponent suites.
 */
import { describe, expect, it } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useReceiptDraft } from '../src/hooks/useReceiptDraft'
import {
  createEmptyDraft, createEmptyItem, toEditableDraft, autoLineTotal,
  autoSubtotal, autoExpectedTotal, validateDraft,
} from '../src/utils/receiptEditor'

describe('Phase 9A: automatic line total', () => {
  it('calculates line total from quantity × unit price (integer sen)', () => {
    expect(autoLineTotal({ quantity: 3, unitPriceSen: 600 })).toBe(1800)
    expect(autoLineTotal({ quantity: 1, unitPriceSen: 1800 })).toBe(1800)
  })

  it('updates when quantity or unit price changes', () => {
    const { result } = renderHook(() => useReceiptDraft('r'))
    act(() => result.current.startManualEntry())
    const id = result.current.draft.items[0].id
    act(() => result.current.updateItem(id, { quantity: 2 }))
    act(() => result.current.updateItem(id, { unitPriceSen: 600 }))
    expect(result.current.draft.items[0].lineTotalSen).toBe(1200)
    act(() => result.current.updateItem(id, { quantity: 3 }))
    expect(result.current.draft.items[0].lineTotalSen).toBe(1800)
    act(() => result.current.updateItem(id, { unitPriceSen: 650 }))
    expect(result.current.draft.items[0].lineTotalSen).toBe(1950)
  })

  it('treats incomplete inputs as unknown (never zero)', () => {
    expect(autoLineTotal({ quantity: 2, unitPriceSen: null })).toBeNull()
    expect(autoLineTotal({ quantity: null, unitPriceSen: 600 })).toBeNull()
    // Invalid quantity blocks calculation too.
    expect(autoLineTotal({ quantity: 0, unitPriceSen: 600 })).toBeNull()
  })

  it('manual line edit creates an explicit override; "use auto" restores', () => {
    const { result } = renderHook(() => useReceiptDraft('r'))
    act(() => result.current.startManualEntry())
    const id = result.current.draft.items[0].id
    act(() => result.current.updateItem(id, { quantity: 2, unitPriceSen: 600 }))
    expect(result.current.draft.items[0].lineTotalAuto).toBe(true)
    expect(result.current.draft.items[0].lineTotalSen).toBe(1200)

    // Override to a promotional price (differs from qty × price).
    act(() => result.current.updateItem(id, { lineTotalSen: 900, lineTotalAuto: false }))
    expect(result.current.draft.items[0].lineTotalSen).toBe(900)
    expect(result.current.draft.items[0].lineTotalAuto).toBe(false)

    // Changing quantity afterwards does NOT overwrite the override.
    act(() => result.current.updateItem(id, { quantity: 5 }))
    expect(result.current.draft.items[0].lineTotalSen).toBe(900)

    // Return to automatic → recalculates from quantity × unit price.
    act(() => result.current.updateItem(id, { lineTotalAuto: true }))
    expect(result.current.draft.items[0].lineTotalSen).toBe(3000) // 5 × 600
  })

  it('manual line edit of the same value is still an explicit override', () => {
    const { result } = renderHook(() => useReceiptDraft('r'))
    act(() => result.current.startManualEntry())
    const id = result.current.draft.items[0].id
    act(() => result.current.updateItem(id, { quantity: 1, unitPriceSen: 1800 }))
    act(() => result.current.updateItem(id, { lineTotalSen: 1800, lineTotalAuto: false }))
    expect(result.current.draft.items[0].lineTotalAuto).toBe(false)
    // But changing qty afterwards does not recalculate an override.
    act(() => result.current.updateItem(id, { quantity: 2 }))
    expect(result.current.draft.items[0].lineTotalSen).toBe(1800)
  })
})

describe('Phase 9A: automatic subtotal', () => {
  it('sums valid line totals and follows add/remove/edit', () => {
    const { result } = renderHook(() => useReceiptDraft('r'))
    act(() => result.current.startManualEntry())
    const a = result.current.draft.items[0].id
    act(() => result.current.updateItem(a, { name: 'A', quantity: 1, unitPriceSen: 1800 }))
    expect(result.current.draft.subtotalSen).toBe(1800)
    act(() => result.current.addItem())
    const b = result.current.draft.items[1].id
    act(() => result.current.updateItem(b, { name: 'B', quantity: 2, unitPriceSen: 600 }))
    expect(result.current.draft.subtotalSen).toBe(3000) // 1800 + 1200
    act(() => result.current.removeItem(a))
    expect(result.current.draft.subtotalSen).toBe(1200)
    act(() => result.current.updateItem(b, { lineTotalSen: 999, lineTotalAuto: false }))
    expect(result.current.draft.subtotalSen).toBe(999)
  })

  it('returns null subtotal while any meaningful item is incomplete', () => {
    const items = [
      { id: '1', name: 'A', quantity: 1, unitPriceSen: 100, lineTotalSen: 100 },
      { id: '2', name: 'B', quantity: 1, unitPriceSen: null, lineTotalSen: null },
    ]
    expect(autoSubtotal(items)).toBeNull()
    // Zero-valued line totals are valid (confirmed zero) and DO sum.
    const zeroed = [
      { id: '1', name: 'A', quantity: 1, unitPriceSen: 100, lineTotalSen: 100 },
      { id: '2', name: 'B', quantity: 1, unitPriceSen: 0, lineTotalSen: 0 },
    ]
    expect(autoSubtotal(zeroed)).toBe(100)
  })

  it('manual subtotal edit overrides; restore-auto recalculates', () => {
    const { result } = renderHook(() => useReceiptDraft('r'))
    act(() => result.current.startManualEntry())
    const id = result.current.draft.items[0].id
    act(() => result.current.updateItem(id, { name: 'A', quantity: 1, unitPriceSen: 1800 }))
    expect(result.current.draft.subtotalAuto).toBe(true)
    act(() => result.current.updateFinancialField('subtotalSen', 1500))
    expect(result.current.draft.subtotalAuto).toBe(false)
    expect(result.current.draft.subtotalSen).toBe(1500)
    // Item changes no longer touch the override.
    act(() => result.current.updateItem(id, { quantity: 2, unitPriceSen: 1800 }))
    expect(result.current.draft.subtotalSen).toBe(1500)
    // Restore auto → recalculates from the items.
    act(() => result.current.restoreSubtotalAuto())
    expect(result.current.draft.subtotalAuto).toBe(true)
    expect(result.current.draft.subtotalSen).toBe(3600)
  })
})

describe('Phase 9A: expected grand total', () => {
  it('computes subtotal + tax + service − discount + rounding (signed)', () => {
    const d = { subtotalSen: 6000, taxSen: 360, serviceChargeSen: 600, discountSen: 500, roundingAdjustmentSen: 0 }
    expect(autoExpectedTotal(d)).toBe(6460)
    const negativeRounding = { ...d, roundingAdjustmentSen: -1 }
    expect(autoExpectedTotal(negativeRounding)).toBe(6459)
    const positiveRounding = { ...d, subtotalSen: 6001, roundingAdjustmentSen: 2 }
    expect(autoExpectedTotal(positiveRounding)).toBe(6463) // 6001+360+600-500+2
  })

  it('returns null when any component is unknown (never assumes zero)', () => {
    expect(autoExpectedTotal({ subtotalSen: 6000, taxSen: 360, serviceChargeSen: null, discountSen: 500, roundingAdjustmentSen: 0 })).toBeNull()
    expect(autoExpectedTotal({ subtotalSen: 6000, taxSen: null, serviceChargeSen: 600, discountSen: 500, roundingAdjustmentSen: null })).toBeNull()
    expect(autoExpectedTotal(createEmptyDraft())).toBeNull()
  })

  it('confirmed zero components are valid inputs', () => {
    const d = { subtotalSen: 1000, taxSen: 0, serviceChargeSen: 0, discountSen: 0, roundingAdjustmentSen: 0 }
    expect(autoExpectedTotal(d)).toBe(1000)
  })
})

describe('Phase 9A: AI-extracted value preservation', () => {
  it('AI drafts keep their line totals and subtotal — no auto flags, no recalculation', () => {
    const aiDraft = toEditableDraft({
      merchantName: 'Campus Cafe', currency: 'MYR',
      items: [
        { name: 'Chicken Chop', quantity: 1, unitPriceSen: 1800, lineTotalSen: 1500 }, // promo price
        { name: 'Coffee', quantity: 2, unitPriceSen: 600, lineTotalSen: 1200 },
      ],
      subtotalSen: 2700, taxSen: 162, serviceChargeSen: 270, discountSen: 0,
      roundingAdjustmentSen: 0, totalSen: 3132, warnings: [],
    })
    // Phase 9C (UX-002): a qty × unit vs line mismatch on a normal AI item
    // indicates a folded discount/discrepancy — the item loads in override
    // mode and the net line total is PRESERVED (never silently recalculated
    // by a qty change). Return-to-auto is an explicit leader action via the
    // editor chip (with confirmation when the discount is flagged).
    expect(aiDraft.items.every((i) => i.lineTotalAuto === true)).toBe(true)
    // AI subtotal: undefined = manual mode, extracted 2700 authoritative.
    expect(aiDraft.subtotalAuto).toBeUndefined()

    const { result } = renderHook(() => useReceiptDraft('r'))
    let seq
    act(() => { seq = result.current.startScan() })
    act(() => result.current.loadFromScan(aiDraft, seq))
    const id = result.current.draft.items[0].id
    // Chicken Chop loads in override mode (qty × unit ≠ line) — the net 1500
    // survives a qty edit untouched.
    expect(result.current.draft.items[0].lineTotalAuto).toBe(false)
    act(() => result.current.updateItem(id, { quantity: 2 }))
    expect(result.current.draft.items[0].lineTotalSen).toBe(1500) // preserved
    // The Coffee line (qty × unit matches) loads in auto mode and does
    // recalculate from qty changes.
    const coffeeId = result.current.draft.items[1].id
    expect(result.current.draft.items[1].lineTotalAuto).toBe(true)
    act(() => result.current.updateItem(coffeeId, { quantity: 3 }))
    expect(result.current.draft.items[1].lineTotalSen).toBe(1800) // 3 × 600
    // AI subtotal: extracted 2700 authoritative (manual mode) — the leader
    // reviews and updates it if needed.
    expect(result.current.draft.subtotalSen).toBe(2700)
    // Folded items (itemLevelDiscountSen present) PRESERVE their net line
    // total — the discount is not silently erased by a qty change.
    const foldedDraft = toEditableDraft({
      merchantName: 'Folded', currency: 'MYR',
      items: [{ name: 'Promo Item', quantity: 1, unitPriceSen: 1850, lineTotalSen: 1295, itemLevelDiscountSen: 555 }],
      subtotalSen: 1295, taxSen: 0, serviceChargeSen: 0, discountSen: 0,
      roundingAdjustmentSen: 0, totalSen: 1295, warnings: [],
    })
    expect(foldedDraft.items[0].lineTotalAuto).toBe(false)
    const r2 = renderHook(() => useReceiptDraft('r2'))
    let seq2
    act(() => { seq2 = r2.result.current.startScan() })
    act(() => r2.result.current.loadFromScan(foldedDraft, seq2))
    const fid = r2.result.current.draft.items[0].id
    act(() => r2.result.current.updateItem(fid, { quantity: 2 }))
    expect(r2.result.current.draft.items[0].lineTotalSen).toBe(1295) // preserved
    // The folded item's own validation still records the qty × unit vs line
    // difference (leader review), not silently erased.
    const foldedValidation = validateDraft(r2.result.current.draft)
    expect(foldedValidation.warnings.some((w) => w.includes('Promo Item'))).toBe(true)
  })

  it('AI drafts can still opt into auto mode explicitly per item (restore chip)', () => {
    const aiDraft = toEditableDraft({
      merchantName: 'X', currency: 'MYR',
      items: [{ name: 'A', quantity: 2, unitPriceSen: 600, lineTotalSen: 900 }],
      subtotalSen: 900, taxSen: 0, serviceChargeSen: 0, discountSen: 0,
      roundingAdjustmentSen: 0, totalSen: 900, warnings: [],
    })
    const { result } = renderHook(() => useReceiptDraft('r'))
    let seq
    act(() => { seq = result.current.startScan() })
    act(() => result.current.loadFromScan(aiDraft, seq))
    const id = result.current.draft.items[0].id
    // Explicit restore-to-auto recalculates 2 × 600 = 1200.
    act(() => result.current.updateItem(id, { lineTotalAuto: true }))
    expect(result.current.draft.items[0].lineTotalSen).toBe(1200)
  })
})

describe('Phase 9A: printed total assistance + reconciliation + confirmation', () => {
  it('Use calculated total populates printed total only explicitly', () => {
    const draft = {
      ...createEmptyDraft(),
      items: [{ ...createEmptyItem('Meal'), quantity: 1, unitPriceSen: 4600, lineTotalSen: 4600 }],
      subtotalSen: 4600, taxSen: 276, serviceChargeSen: 460, discountSen: 500,
      roundingAdjustmentSen: -1, totalSen: null,
    }
    const expected = autoExpectedTotal(draft)
    expect(expected).toBe(4835)
    // Simulating the button: the printed total is set only by the explicit
    // action, and is independently reconciled afterwards.
    const after = { ...draft, totalSen: expected }
    expect(validateDraft(after).status).toBe('READY')
    // A mismatching printed total surfaces TOTAL_MISMATCH, not silent acceptance.
    const mismatched = { ...draft, totalSen: 4800 }
    expect(validateDraft(mismatched).status).toBe('TOTAL_MISMATCH')
  })

  it('confirmation is invalidated by any edit after confirmation', () => {
    const { result } = renderHook(() => useReceiptDraft('r'))
    act(() => result.current.startManualEntry())
    const id = result.current.draft.items[0].id
    act(() => result.current.updateItem(id, { name: 'A', quantity: 1, unitPriceSen: 1800 }))
    act(() => result.current.updateFinancialField('taxSen', 0))
    act(() => result.current.updateFinancialField('serviceChargeSen', 0))
    act(() => result.current.updateFinancialField('discountSen', 0))
    act(() => result.current.updateFinancialField('roundingAdjustmentSen', 0))
    act(() => result.current.updateFinancialField('totalSen', 1800))
    act(() => result.current.confirm())
    expect(result.current.confirmed).toBe(true)
    // Any edit (including auto-calc updates) invalidates confirmation.
    act(() => result.current.updateItem(id, { quantity: 2 }))
    expect(result.current.confirmed).toBe(false)
    act(() => result.current.confirm())
    act(() => result.current.updateFinancialField('taxSen', 100))
    expect(result.current.confirmed).toBe(false)
    act(() => result.current.confirm())
    act(() => result.current.restoreSubtotalAuto())
    expect(result.current.confirmed).toBe(false)
  })
})
