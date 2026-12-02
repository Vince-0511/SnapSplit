/**
 * Phase 9A.5: missing unit price auto-derivation.
 *
 * Real Malaysian receipts often omit the unit price column — AI extracts
 * quantity + line total but returns null for unit price. Derivation fills
 * the unit price only when the line total divides exactly by quantity in
 * integer sen; non-divisible totals surface guidance instead of silent
 * rounding. Derived values are marked `unitPriceDerived` and never overwrite
 * extracted or manually entered unit prices.
 */
import { describe, expect, it } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useReceiptDraft } from '../src/hooks/useReceiptDraft'
import { deriveUnitPrice, createEmptyDraft, createEmptyItem, validateDraft } from '../src/utils/receiptEditor'

describe('Phase 9A.5: deriveUnitPrice (pure helper)', () => {
  it('derives exactly divisible unit prices (owner examples)', () => {
    // Qty 2, RM 6.00 → RM 3.00
    expect(deriveUnitPrice({ quantity: 2, unitPriceSen: null, lineTotalSen: 600 })).toBe(300)
    // Qty 1, RM 12.00 → RM 12.00
    expect(deriveUnitPrice({ quantity: 1, unitPriceSen: null, lineTotalSen: 1200 })).toBe(1200)
    // Qty 2, RM 17.00 → RM 8.50 (850 sen — exact integer sen)
    expect(deriveUnitPrice({ quantity: 2, unitPriceSen: null, lineTotalSen: 1700 })).toBe(850)
  })

  it('returns null for non-divisible totals (no silent rounding)', () => {
    // Qty 3, RM 10.00 → 1000/3 is not an integer — user resolves manually.
    expect(deriveUnitPrice({ quantity: 3, unitPriceSen: null, lineTotalSen: 1000 })).toBeNull()
  })

  it('never overwrites an existing unit price', () => {
    expect(deriveUnitPrice({ quantity: 2, unitPriceSen: 400, lineTotalSen: 600 })).toBeNull()
  })

  it('returns null for invalid quantities and line totals', () => {
    expect(deriveUnitPrice({ quantity: 0, unitPriceSen: null, lineTotalSen: 600 })).toBeNull()
    expect(deriveUnitPrice({ quantity: null, unitPriceSen: null, lineTotalSen: 600 })).toBeNull()
    expect(deriveUnitPrice({ quantity: 2, unitPriceSen: null, lineTotalSen: null })).toBeNull()
    expect(deriveUnitPrice({ quantity: 2, unitPriceSen: null, lineTotalSen: -600 })).toBeNull()
  })
})

describe('Phase 9A.5: derivation in the draft hook', () => {
  function startManual(hook) {
    act(() => hook.result.current.startManualEntry())
    return hook.result.current.draft.items[0].id
  }

  it('AI load derives unit price for missing-unit items and marks them', () => {
    const aiDraft = {
      merchantName: 'Warung', currency: 'MYR',
      items: [
        { name: 'Teh Ais', quantity: 2, unitPriceSen: null, lineTotalSen: 600 },
        { name: 'Nasi', quantity: 1, unitPriceSen: 500, lineTotalSen: 500 },
      ],
      subtotalSen: 1100, taxSen: 0, serviceChargeSen: 0, discountSen: 0,
      roundingAdjustmentSen: 0, totalSen: 1100, warnings: [],
    }
    const { result } = renderHook(() => useReceiptDraft('r'))
    let seq
    act(() => { seq = result.current.startScan() })
    act(() => result.current.loadFromScan(aiDraft, seq))
    const [derived, extracted] = result.current.draft.items
    expect(derived.unitPriceSen).toBe(300)
    expect(derived.unitPriceDerived).toBe(true)
    // Extracted unit price untouched, not marked derived.
    expect(extracted.unitPriceSen).toBe(500)
    expect(extracted.unitPriceDerived).toBe(false)
    // Reconciliation still matches (line totals authoritative).
    expect(validateDraft(result.current.draft).subtotalDiffSen).toBe(0)
  })

  it('AI load leaves non-divisible items unresolved (no rounding)', () => {
    const aiDraft = {
      merchantName: 'Warung', currency: 'MYR',
      items: [{ name: 'Shared Plate', quantity: 3, unitPriceSen: null, lineTotalSen: 1000 }],
      subtotalSen: 1000, taxSen: 0, serviceChargeSen: 0, discountSen: 0,
      roundingAdjustmentSen: 0, totalSen: 1000, warnings: [],
    }
    const { result } = renderHook(() => useReceiptDraft('r'))
    let seq
    act(() => { seq = result.current.startScan() })
    act(() => result.current.loadFromScan(aiDraft, seq))
    const item = result.current.draft.items[0]
    expect(item.unitPriceSen).toBeNull()
    expect(item.unitPriceDerived).toBe(false)
    // The item blocks READY until the user enters a unit price manually.
    expect(validateDraft(result.current.draft).status).not.toBe('READY')
  })

  it('manual entry derives the unit price when the line total is committed', () => {
        const hook = renderHook(() => useReceiptDraft('r'))
    const { result } = hook
    const id = startManual(hook)
    act(() => result.current.updateItem(id, { name: 'Iced Coffee' }))
    act(() => result.current.updateItem(id, { quantity: 2 }))
    act(() => result.current.updateItem(id, { lineTotalSen: 600, lineTotalAuto: false }))
    const item = result.current.draft.items[0]
    expect(item.unitPriceSen).toBe(300)
    expect(item.unitPriceDerived).toBe(true)
    // Auto line total recomputes consistently: qty × derived unit = line.
    expect(item.lineTotalSen).toBe(600)
  })

  it('entering a unit price manually clears the derived marker', () => {
        const hook = renderHook(() => useReceiptDraft('r'))
    const { result } = hook
    const id = startManual(hook)
    act(() => result.current.updateItem(id, { quantity: 2, lineTotalSen: 600, lineTotalAuto: false }))
    expect(result.current.draft.items[0].unitPriceDerived).toBe(true)
    // User overrides the derived unit price with their own value.
    act(() => result.current.updateItem(id, { unitPriceSen: 250, unitPriceDerived: false }))
    expect(result.current.draft.items[0].unitPriceSen).toBe(250)
    expect(result.current.draft.items[0].unitPriceDerived).toBe(false)
  })

  it('quantity change on a derived unit recalculates the line and re-derives consistently (no loop)', () => {
        const hook = renderHook(() => useReceiptDraft('r'))
    const { result } = hook
    const id = startManual(hook)
    act(() => result.current.updateItem(id, { quantity: 2, lineTotalSen: 600, lineTotalAuto: false }))
    expect(result.current.draft.items[0].unitPriceSen).toBe(300)
    // Switch back to auto line mode → line = qty × unit = 600 (stable).
    act(() => result.current.updateItem(id, { lineTotalAuto: true }))
    expect(result.current.draft.items[0].lineTotalSen).toBe(600)
    expect(result.current.draft.items[0].unitPriceSen).toBe(300)
    // Change quantity → line recalcs (3 × 300 = 900); re-derivation returns
    // the same unit (900 % 3 = 300) — a fixed point, no oscillation.
    act(() => result.current.updateItem(id, { quantity: 3 }))
    expect(result.current.draft.items[0].lineTotalSen).toBe(900)
    expect(result.current.draft.items[0].unitPriceSen).toBe(300)
  })

  it('clears the derived marker when inputs change and derivation becomes impossible', () => {
        const hook = renderHook(() => useReceiptDraft('r'))
    const { result } = hook
    const id = startManual(hook)
    act(() => result.current.updateItem(id, { quantity: 3, lineTotalSen: 900, lineTotalAuto: false }))
    expect(result.current.draft.items[0].unitPriceDerived).toBe(true)
    // Line edited to a non-divisible value (1000 / 3 has no integer-sen unit)
    // → the derived unit is stale and cannot be re-derived: it is cleared for
    // manual resolution rather than silently rounded.
    act(() => result.current.updateItem(id, { lineTotalSen: 1000, lineTotalAuto: false }))
    const item = result.current.draft.items[0]
    expect(item.unitPriceSen).toBeNull()
    expect(item.unitPriceDerived).toBe(false)
  })

  it('manual line override with existing unit price never alters that price', () => {
        const hook = renderHook(() => useReceiptDraft('r'))
    const { result } = hook
    const id = startManual(hook)
    act(() => result.current.updateItem(id, { quantity: 2, unitPriceSen: 400, lineTotalSen: 800, lineTotalAuto: false }))
    act(() => result.current.updateItem(id, { lineTotalSen: 500, lineTotalAuto: false }))
    const item = result.current.draft.items[0]
    // Override line (promotional price) — unit stays as entered, not re-derived.
    expect(item.lineTotalSen).toBe(500)
    expect(item.unitPriceSen).toBe(400)
    expect(item.unitPriceDerived).toBe(false)
  })

  it('derived unit prices keep the full financial pipeline intact', () => {
    const draft = {
      ...createEmptyDraft(),
      items: [
        { ...createEmptyItem('Teh Ais'), quantity: 2, unitPriceSen: 300, lineTotalSen: 600, unitPriceDerived: true },
        { ...createEmptyItem('Nasi'), quantity: 1, unitPriceSen: 500, lineTotalSen: 500 },
      ],
      subtotalSen: 1100, taxSen: 66, serviceChargeSen: 110, discountSen: 0,
      roundingAdjustmentSen: -1, totalSen: 1275,
    }
    const v = validateDraft(draft)
    // Derived unit prices participate in validation exactly like entered ones.
    expect(v.status).toBe('READY')
    expect(v.subtotalDiffSen).toBe(0)
  })
})
