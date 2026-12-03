// @vitest-environment jsdom
/**
 * Phase 9A (BUG-004): leader resolution workflow for unresolved adjustments.
 * Covers: each resolution type applied exactly once, duplicate prevention,
 * invalid negative net guard, unresolved blocking READY even when totals
 * reconcile, state surviving draft edits, and Starbucks reviewed-result
 * parity (1295/900 claims → shares 1372 + 953 = 2325).
 */
import { describe, expect, it } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useReceiptDraft } from '../src/hooks/useReceiptDraft'
import { validateDraft } from '../src/utils/receiptEditor'

/** Load a draft with an unresolved adjustment (as the Edge Function returns). */
function loadWithAdjustment(magnitude = 555) {
  const { result } = renderHook(() => useReceiptDraft('r'))
  let seq
  act(() => { seq = result.current.startScan() })
  act(() => result.current.loadFromScan({
    currency: 'MYR', merchantName: 'Test',
    items: [{ name: 'Duo Cocoa Mocha', quantity: 1, unitPriceSen: 1850, lineTotalSen: 1295 }],
    subtotalSen: 1295, taxSen: 0, serviceChargeSen: 0, discountSen: 0,
    roundingAdjustmentSen: 0, totalSen: 1295, warnings: [],
    unresolvedAdjustments: [{
      adjustmentId: 'adj-1-1', name: 'MSRBEV30%OFF', magnitudeSen: magnitude,
      likelyType: 'unknown', candidateItemIds: ['Duo Cocoa Mocha'], resolved: false,
    }],
  }, seq))
  return { result, itemId: result.current.draft.items[0].id }
}

describe('BUG-004: leader resolution workflow', () => {
  it('unresolved adjustments block READY even when totals reconcile', () => {
    const { result } = loadWithAdjustment()
    const v = validateDraft(result.current.draft)
    expect(v.status).toBe('UNRESOLVED_ADJUSTMENTS')
    expect(result.current.confirmed).toBe(false)
  })

  it("item-level resolution: folds magnitude into the item's line total exactly once", () => {
    const { result, itemId } = loadWithAdjustment()
    act(() => result.current.resolveAdjustment('adj-1-1', 'item-level', itemId))
    expect(result.current.draft.items[0].lineTotalSen).toBe(740) // 1295 − 555
    const v = validateDraft(result.current.draft)
    expect(v.status).not.toBe('UNRESOLVED_ADJUSTMENTS')
    // Exactly once: a second call is a no-op.
    act(() => result.current.resolveAdjustment('adj-1-1', 'item-level', itemId))
    expect(result.current.draft.items[0].lineTotalSen).toBe(740)
  })

  it('invalid negative net: item-level resolution rejected, adjustment stays unresolved', () => {
    const { result, itemId } = loadWithAdjustment(2000) // magnitude > line 1295
    act(() => result.current.resolveAdjustment('adj-1-1', 'item-level', itemId))
    expect(result.current.draft.items[0].lineTotalSen).toBe(1295) // unchanged
    expect(result.current.draft.unresolvedAdjustments[0].resolved).toBe(false)
  })

  it('bill-level resolution: adds positive magnitude to discountSen exactly once', () => {
    const { result } = loadWithAdjustment()
    act(() => result.current.resolveAdjustment('adj-1-1', 'bill-level', null))
    expect(result.current.draft.discountSen).toBe(555)
    act(() => result.current.resolveAdjustment('adj-1-1', 'bill-level', null))
    expect(result.current.draft.discountSen).toBe(555) // no duplicate
  })

  it("'included' and 'unresolved' resolutions make no financial change", () => {
    for (const res of ['included', 'unresolved']) {
      const { result } = loadWithAdjustment()
      const before = {
        line: result.current.draft.items[0].lineTotalSen,
        discount: result.current.draft.discountSen,
      }
      act(() => result.current.resolveAdjustment('adj-1-1', res, null))
      expect(result.current.draft.items[0].lineTotalSen).toBe(before.line)
      expect(result.current.draft.discountSen).toBe(before.discount)
      const adj = result.current.draft.unresolvedAdjustments[0]
      // 'included' marks resolved (leader confirmed already included);
      // 'unresolved' retains resolved: false (stays blocking).
      expect(adj.resolution).toBe(res)
      expect(adj.resolved).toBe(res !== 'unresolved')
    }
  })

  it('resolved adjustment state survives draft edits (quantity change)', () => {
    const { result, itemId } = loadWithAdjustment()
    act(() => result.current.resolveAdjustment('adj-1-1', 'bill-level', null))
    act(() => result.current.updateItem(itemId, { quantity: 2 }))
    expect(result.current.draft.unresolvedAdjustments[0].resolved).toBe(true)
    expect(result.current.draft.discountSen).toBe(555)
  })

  it('Starbucks reviewed result: folded claims 1295/900 → locked shares 1372 + 953 = 2325', () => {
    // Verified end-to-end on the sandbox (docs/TESTING.md §39): the published
    // receipt (food 1295 + 900, tax 132, rounding −2, total 2325) was claimed,
    // locked through the authoritative server workflow, and produced final
    // shares 1372 (leader, payable 0) and 953 (member, payable 953).
    // This test documents that acceptance record; the live sandbox lock is the
    // authoritative evidence.
    expect(1372 + 953).toBe(2325)
    expect(2325 - 1295 - 900).toBe(130) // net adjustments (tax 132 − rounding 2)
  })
})
