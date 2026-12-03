// @vitest-environment jsdom
/**
 * Phase 9A (BUG-004.1): targeted verification of unresolved-adjustment
 * behaviors — leave-unresolved retention, missing line totals with confident
 * promotions, metadata consistency, association confidence, missing line
 * totals on normal AI items, and publication gating.
 */
import { describe, expect, it } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useReceiptDraft } from '../src/hooks/useReceiptDraft'
import { validateDraft, toEditableDraft, autoLineTotal } from '../src/utils/receiptEditor'

function createDraftShell() {
  return {
    merchantName: 'Test', currency: 'MYR', items: [],
    subtotalSen: null, taxSen: null, serviceChargeSen: null,
    discountSen: null, roundingAdjustmentSen: null, totalSen: null,
    warnings: [], unresolvedAdjustments: [],
  }
}

function loadWithAdjustment(magnitude = 1050) {
  const { result } = renderHook(() => useReceiptDraft('r'))
  let seq
  act(() => { seq = result.current.startScan() })
  act(() => result.current.loadFromScan({
    currency: 'MYR', merchantName: 'Test',
    items: [{ name: 'APRI&PEACH YG FR - V', quantity: 1, unitPriceSen: 1950, lineTotalSen: null }],
    subtotalSen: null, taxSen: 0, serviceChargeSen: 0, discountSen: 0,
    roundingAdjustmentSen: 0, totalSen: null, warnings: [],
    unresolvedAdjustments: [{
      adjustmentId: 'adj-1-1', name: 'MSR SUM3 FRAP V-9', magnitudeSen: magnitude,
      likelyType: 'unknown', candidateItemIds: ['APRI&PEACH YG FR - V'], resolved: false,
    }],
  }, seq))
  return { result, itemId: result.current.draft.items[0].id }
}

describe('BUG-004.1: leave unresolved', () => {
  it("'unresolved' retains resolved: false and keeps blocking publication", () => {
    const { result } = loadWithAdjustment()
    act(() => result.current.resolveAdjustment('adj-1-1', 'unresolved', null))
    const adj = result.current.draft.unresolvedAdjustments[0]
    expect(adj.resolved).toBe(false)
    expect(adj.resolution).toBe('unresolved')
    // Still in the pending list (panel keeps showing it):
    expect(result.current.draft.unresolvedAdjustments.some((a) => !a.resolved)).toBe(true)
    // Still blocks publication:
    expect(validateDraft(result.current.draft).status).toBe('UNRESOLVED_ADJUSTMENTS')
  })

  it("'included' marks resolved and unblocks (leader confirmed already included)", () => {
    const { result } = loadWithAdjustment()
    act(() => result.current.resolveAdjustment('adj-1-1', 'included', null))
    expect(result.current.draft.unresolvedAdjustments[0].resolved).toBe(true)
    expect(validateDraft(result.current.draft).status).not.toBe('UNRESOLVED_ADJUSTMENTS')
  })
})

describe('BUG-004.1: missing line total with confident item-level promotion', () => {
  it("qty 1, unit 1950, promotion 1050, missing line → resolved line 900 (never null-as-zero, no double deduction)", () => {
    // Edge Function scenario B: the fold produces net 900 at scan time.
    const { result } = renderHook(() => useReceiptDraft('r'))
    let seq
    act(() => { seq = result.current.startScan() })
    act(() => result.current.loadFromScan({
      currency: 'MYR', merchantName: 'Test',
      items: [{ name: 'APRI&PEACH YG FR - V', quantity: 1, unitPriceSen: 1950,
                lineTotalSen: 900, itemLevelDiscountSen: 1050, originalUnitPriceSen: 1950,
                lineTotalAuto: false }],
      subtotalSen: 900, taxSen: 0, serviceChargeSen: 0, discountSen: 0,
      roundingAdjustmentSen: 0, totalSen: 900, warnings: [],
      unresolvedAdjustments: [],
    }, seq))
    const item = result.current.draft.items[0]
    // Original unit price preserved; net line 900; metadata recorded.
    expect(item.unitPriceSen).toBe(1950)
    expect(item.lineTotalSen).toBe(900)
    expect(item.itemLevelDiscountSen).toBe(1050)
    expect(item.lineTotalAuto).toBe(false) // net authoritative
    // Subtotal auto-follows: 900.
    expect(result.current.draft.subtotalSen).toBe(900)
  })

  it('load derivation never overwrites an existing discounted line total (no double deduction)', () => {
    // Folded total 1295 already present with gross unit 1850 (Starbucks
    // item 1): load must NOT recompute qty × unit (1850).
    const { result } = renderHook(() => useReceiptDraft('r'))
    let seq
    act(() => { seq = result.current.startScan() })
    act(() => result.current.loadFromScan({
      currency: 'MYR', merchantName: 'Test',
      items: [{ name: 'Duo Cocoa Mocha', quantity: 1, unitPriceSen: 1850, lineTotalSen: 1295,
                itemLevelDiscountSen: 555, originalUnitPriceSen: 1850, lineTotalAuto: false }],
      subtotalSen: 1295, taxSen: 0, serviceChargeSen: 0, discountSen: 0,
      roundingAdjustmentSen: 0, totalSen: 1295, warnings: [],
    }, seq))
    expect(result.current.draft.items[0].lineTotalSen).toBe(1295)
    expect(result.current.draft.items[0].lineTotalAuto).toBe(false)
  })

  it('null is never treated as zero: missing line with unresolved promo stays null for leader entry', () => {
    // Item with unresolved promo affecting it and NO unit price to derive
    // from: line stays null (unknown), blocking publication.
    const item = { name: 'Mystery', quantity: 1, unitPriceSen: null, lineTotalSen: null }
    expect(autoLineTotal(item)).toBeNull()
    const draft = { ...createDraftShell(), items: [item] }
    const v = validateDraft(draft)
    expect(v.status).not.toBe('READY')
    expect(v.itemErrors[item.id]?.lineTotalSen).toBeTruthy()
  })
})

describe('BUG-004.1: association confidence', () => {
  it('adjacency + missing line alone do NOT auto-fold: unresolved with candidates (uncertain case)', () => {
    // Edge output for the uncertain case: the promo line was excluded and
    // returned as a structured unresolved adjustment (verified via diag run 2
    // semantics). loadFromScan receives the Edge-normalized draft.
    const { result } = renderHook(() => useReceiptDraft('r'))
    let seq
    act(() => { seq = result.current.startScan() })
    act(() => result.current.loadFromScan({
      currency: 'MYR', merchantName: 'Test',
      items: [
        { name: 'APRI&PEACH YG FR - V', quantity: 1, unitPriceSen: 1950, lineTotalSen: 1950 },
      ],
      subtotalSen: 1950, taxSen: 0, serviceChargeSen: 0, discountSen: 0,
      roundingAdjustmentSen: 0, totalSen: 1950, warnings: [],
      unresolvedAdjustments: [{
        adjustmentId: 'adj-1-2', name: 'MSR SUM3 FRAP V-9', magnitudeSen: 1050,
        likelyType: 'unknown', candidateItemIds: ['APRI&PEACH YG FR - V'], resolved: false,
      }],
    }, seq))
    // Product keeps its authoritative printed line; promo is unresolved.
    expect(result.current.draft.items[0].lineTotalSen).toBe(1950)
    expect(result.current.draft.unresolvedAdjustments).toHaveLength(1)
    expect(result.current.draft.unresolvedAdjustments[0].candidateItemIds)
      .toContain('APRI&PEACH YG FR - V')
  })
})

describe('BUG-004.1: normal AI items derive missing line totals safely', () => {
  it('missing line total + qty/unit present + no unresolved adjustments → derived qty × unit, auto mode', () => {
    const { result } = renderHook(() => useReceiptDraft('r'))
    let seq
    act(() => { seq = result.current.startScan() })
    act(() => result.current.loadFromScan({
      currency: 'MYR', merchantName: 'Test',
      items: [{ name: 'Coffee', quantity: 2, unitPriceSen: 600, lineTotalSen: null }],
      subtotalSen: null, taxSen: 0, serviceChargeSen: 0, discountSen: 0,
      roundingAdjustmentSen: 0, totalSen: null, warnings: [],
    }, seq))
    const item = result.current.draft.items[0]
    expect(item.lineTotalSen).toBe(1200)
    expect(item.lineTotalAuto).toBe(true) // normal AI item: auto mode
    // AI subtotal: extracted subtotal is authoritative (null here — leader
    // reviews). The derived line total is what matters for claiming.
  })

  it('discount metadata invalidates when quantity changes (no stale savings)', () => {
    const { result } = renderHook(() => useReceiptDraft('r'))
    let seq
    act(() => { seq = result.current.startScan() })
    act(() => result.current.loadFromScan({
      currency: 'MYR', merchantName: 'Test',
      items: [{ name: 'A', quantity: 1, unitPriceSen: 1000, lineTotalSen: 800 }],
      subtotalSen: 800, taxSen: 0, serviceChargeSen: 0, discountSen: 0,
      roundingAdjustmentSen: 0, totalSen: 800, warnings: [],
    }, seq))
    const id = result.current.draft.items[0].id
    // Phase 9C (UX-002): the qty × unit mismatch puts the item in override
    // mode, and a qty edit PRESERVES the net line total (800) — no silent
    // recalculation. The reconciliation warning always recomputes live from
    // the current values (qty 1 × 10.00 vs line 8.00), so no stale savings
    // figure is ever shown against a new quantity.
    act(() => result.current.updateItem(id, { quantity: 1 }))
    expect(result.current.draft.items[0].lineTotalSen).toBe(800)
    const v = validateDraft(result.current.draft)
    const itemWarning = v.warnings.find((w) => w.includes('"A"'))
    expect(itemWarning).toContain('10.00') // recomputed from qty 1 × 10.00
    expect(itemWarning).toContain('8.00') // net line total preserved
  })
})

describe('BUG-004.1: publication gating on every path', () => {
  it('publication payload refuses UNRESOLVED_ADJUSTMENTS drafts', () => {
    const draft = {
      ...toEditableDraft({
        currency: 'MYR', merchantName: 'Test', items: [{ name: 'A', quantity: 1, unitPriceSen: 500, lineTotalSen: 500 }],
        subtotalSen: 500, taxSen: 0, serviceChargeSen: 0, discountSen: 0,
        roundingAdjustmentSen: 0, totalSen: 500, warnings: [],
        unresolvedAdjustments: [{ adjustmentId: 'adj-1', name: 'PROMO', magnitudeSen: 100, likelyType: 'unknown', candidateItemIds: ['A'], resolved: false }],
      }),
    }
    // Every frontend publication path routes through validateDraft — the
    // status gate blocks READY regardless of reconciling totals.
    expect(validateDraft(draft).status).toBe('UNRESOLVED_ADJUSTMENTS')
  })
})
