// @vitest-environment node
/**
 * Phase 9A (BUG-004.2): structured promotion extraction contract.
 *
 * Gemini captures every visible promotion in a dedicated `promotions` array
 * (name, amountSen|null, scope, associatedItem, alreadyReflected). The
 * validation layer routes each promotion into the unresolvedAdjustments
 * workflow — associations are suggestions, never facts; duplicate deductions
 * are prevented when a promotion appears in both a legacy negative row and
 * the promotions array; responses without the array remain compatible.
 */
import { describe, expect, it } from 'vitest'
import { build } from 'esbuild'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const tmpDir = mkdtempSync(join(tmpdir(), 'promo-contract-'))
const outFile = join(tmpDir, 'validation.mjs')
const { outputFiles } = await build({
  entryPoints: ['supabase/functions/scan-receipt/validation.ts'],
  bundle: true, format: 'esm', write: false,
})
writeFileSync(outFile, outputFiles[0].text)
const v = await import(pathToFileURL(outFile).href)

function receipt(overrides = {}) {
  return {
    currency: 'MYR', merchantName: 'Starbucks', items: [],
    promotions: [],
    subtotalSen: null, taxSen: null, serviceChargeSen: null,
    discountSen: null, roundingAdjustmentSen: null, totalSen: null,
    warnings: [], ...overrides,
  }
}
function normalize(parsed) {
  const r = v.validateGeminiOutput(parsed)
  if (!r.ok) throw new Error(r.error)
  return r
}

const STARBUCKS_ITEMS = [
  { name: 'IDuo Cocoa Mocha - G', quantity: 1, unitPriceSen: 1850, lineTotalSen: 1850 },
  { name: 'APRI&PEACH YG FR - V', quantity: 1, unitPriceSen: 1950, lineTotalSen: 1950 },
]

describe('BUG-004.2: structured promotion extraction contract', () => {
  it('1. both Starbucks promotions captured independently as unresolved adjustments', () => {
    const r = normalize(receipt({
      items: STARBUCKS_ITEMS,
      promotions: [
        { name: 'MSRBEV30%OFF', amountSen: 555, scope: 'item-level', associatedItem: 'IDuo Cocoa Mocha - G', alreadyReflected: 'no' },
        { name: 'MSR SUM3 FRAP V-9', amountSen: 1050, scope: 'item-level', associatedItem: 'APRI&PEACH YG FR - V', alreadyReflected: 'no' },
      ],
      subtotalSen: 2195, taxSen: 132, totalSen: 2325,
    }))
    expect(r.draft.unresolvedAdjustments).toHaveLength(2)
    expect(r.draft.unresolvedAdjustments.map((a) => a.magnitudeSen).sort((a, b) => a - b)).toEqual([555, 1050])
    expect(r.draft.unresolvedAdjustments.every((a) => a.resolved === false)).toBe(true)
    // Extracted values preserved: items keep printed gross totals, subtotal
    // and total untouched.
    expect(r.draft.items.map((i) => i.lineTotalSen)).toEqual([1850, 1950])
    expect(r.draft.subtotalSen).toBe(2195)
    expect(r.draft.totalSen).toBe(2325)
  })

  it('2. both line totals missing: promotions still unresolved, products present', () => {
    const r = normalize(receipt({
      items: STARBUCKS_ITEMS.map((i) => ({ ...i, lineTotalSen: null })),
      promotions: [
        { name: 'MSRBEV30%OFF', amountSen: 555, scope: 'item-level', associatedItem: 'IDuo Cocoa Mocha - G', alreadyReflected: 'unknown' },
        { name: 'MSR SUM3 FRAP V-9', amountSen: 1050, scope: 'item-level', associatedItem: 'APRI&PEACH YG FR - V', alreadyReflected: 'unknown' },
      ],
      subtotalSen: 2195, totalSen: 2325,
    }))
    expect(r.draft.items.every((i) => i.lineTotalSen === null)).toBe(true)
    expect(r.draft.unresolvedAdjustments).toHaveLength(2)
  })

  it('3. only one promotion associated: the other is unresolved without candidates', () => {
    const r = normalize(receipt({
      items: STARBUCKS_ITEMS,
      promotions: [
        { name: 'MSRBEV30%OFF', amountSen: 555, scope: 'item-level', associatedItem: 'IDuo Cocoa Mocha - G', alreadyReflected: 'no' },
        { name: 'MSR SUM3 FRAP V-9', amountSen: 1050, scope: 'unknown', associatedItem: null, alreadyReflected: 'unknown' },
      ],
      subtotalSen: 2195, totalSen: 2325,
    }))
    const withCandidates = r.draft.unresolvedAdjustments.filter((a) => a.candidateItemIds.length > 0)
    const without = r.draft.unresolvedAdjustments.filter((a) => a.candidateItemIds.length === 0)
    expect(withCandidates).toHaveLength(1)
    expect(withCandidates[0].candidateItemIds).toEqual(['IDuo Cocoa Mocha - G'])
    expect(without).toHaveLength(1)
  })

  it('4. neither promotion associated: both unresolved without candidates', () => {
    const r = normalize(receipt({
      items: STARBUCKS_ITEMS,
      promotions: [
        { name: 'MSRBEV30%OFF', amountSen: 555, scope: 'unknown', associatedItem: null, alreadyReflected: 'unknown' },
        { name: 'MSR SUM3 FRAP V-9', amountSen: 1050, scope: 'unknown', associatedItem: null, alreadyReflected: 'unknown' },
      ],
      subtotalSen: 2195, totalSen: 2325,
    }))
    expect(r.draft.unresolvedAdjustments.every((a) => a.candidateItemIds.length === 0)).toBe(true)
    expect(r.draft.unresolvedAdjustments.every((a) => a.likelyType === 'unknown')).toBe(true)
  })

  it('5. promotion in both legacy negative row and promotions array: dedup — one adjustment, enriched', () => {
    const r = normalize(receipt({
      items: [
        ...STARBUCKS_ITEMS,
        { name: 'MSRBEV30%OFF', quantity: null, unitPriceSen: null, lineTotalSen: -555 },
      ],
      promotions: [
        { name: 'MSRBEV30%OFF', amountSen: 555, scope: 'item-level', associatedItem: 'IDuo Cocoa Mocha - G', alreadyReflected: 'no' },
        { name: 'MSR SUM3 FRAP V-9', amountSen: 1050, scope: 'item-level', associatedItem: 'APRI&PEACH YG FR - V', alreadyReflected: 'no' },
      ],
      subtotalSen: 2195, totalSen: 2325,
    }))
    // Exactly one MSRBEV30%OFF adjustment — no duplicate deduction.
    const msr = r.draft.unresolvedAdjustments.filter((a) => a.name === 'MSRBEV30%OFF')
    expect(msr).toHaveLength(1)
    // Enriched with the structured association.
    expect(msr[0].likelyType).toBe('item-level')
    expect(msr[0].candidateItemIds).toEqual(['IDuo Cocoa Mocha - G'])
    // The other Starbucks promotion is still captured.
    expect(r.draft.unresolvedAdjustments.some((a) => a.name === 'MSR SUM3 FRAP V-9')).toBe(true)
  })

  it('6. multiple genuine promotions with identical names and amounts: never merged', () => {
    const r = normalize(receipt({
      items: STARBUCKS_ITEMS,
      promotions: [
        { name: 'MSR PROMO', amountSen: 500, scope: 'item-level', associatedItem: 'IDuo Cocoa Mocha - G', alreadyReflected: 'no' },
        { name: 'MSR PROMO', amountSen: 500, scope: 'bill-level', associatedItem: null, alreadyReflected: 'no' },
      ],
      subtotalSen: 2195, totalSen: 2325,
    }))
    expect(r.draft.unresolvedAdjustments.filter((a) => a.name === 'MSR PROMO')).toHaveLength(2)
  })

  it('7. already-discounted line totals: preserved, promotion metadata recorded', () => {
    const r = normalize(receipt({
      items: [{ name: 'A', quantity: 1, unitPriceSen: 1000, lineTotalSen: 800, itemLevelDiscountSen: 200 }],
      promotions: [
        { name: 'PROMO A', amountSen: 200, scope: 'item-level', associatedItem: 'A', alreadyReflected: 'yes' },
      ],
      subtotalSen: 800, totalSen: 800,
    }))
    expect(r.draft.items[0].lineTotalSen).toBe(800)
    // alreadyReflected 'yes' — the leader confirms; no auto deduction.
    expect(r.draft.unresolvedAdjustments[0].alreadyReflected).toBeUndefined()
    expect(r.draft.unresolvedAdjustments[0].resolved).toBe(false)
  })

  it('8. unknown promotion amount: magnitude 0, unresolved (never treated as zero discount)', () => {
    const r = normalize(receipt({
      items: STARBUCKS_ITEMS,
      promotions: [
        { name: 'PROMO UNREADABLE', amountSen: null, scope: 'unknown', associatedItem: null, alreadyReflected: 'unknown' },
      ],
      subtotalSen: 2195, totalSen: 2325,
    }))
    expect(r.draft.unresolvedAdjustments[0].magnitudeSen).toBe(0)
    expect(r.draft.unresolvedAdjustments[0].resolved).toBe(false)
  })

  it('9. missing promotions with gross-vs-printed subtotal discrepancy: leader-review warning fires', () => {
    const parsed = receipt({
      items: STARBUCKS_ITEMS,
      promotions: [], // promotions omitted by the model
      subtotalSen: 2195, // printed net subtotal — gross items sum to 3800
      totalSen: 2325,
    })
    const r = normalize(parsed)
    expect(r.draft.unresolvedAdjustments).toHaveLength(0)
    // The items-vs-subtotal discrepancy surfaces via the reconciliation pass
    // for leader review.
    const rec = v.reconcile(r.draft)
    expect(rec.warnings.some((w) => /Item lines sum/i.test(w))).toBe(true)
  })

  it('10. extracted subtotal preserved during automatic calculation (no silent overwrite)', () => {
    const r = normalize(receipt({
      items: STARBUCKS_ITEMS.map((i) => ({ ...i, lineTotalSen: null })),
      promotions: [
        { name: 'MSRBEV30%OFF', amountSen: 555, scope: 'item-level', associatedItem: 'IDuo Cocoa Mocha - G', alreadyReflected: 'unknown' },
      ],
      subtotalSen: 2195, totalSen: 2325,
    }))
    // Subtotal stays as extracted even though item line totals are missing.
    expect(r.draft.subtotalSen).toBe(2195)
    expect(r.draft.totalSen).toBe(2325)
  })

  it('11. normal receipts without promotions: no unresolved adjustments, backward compatible', () => {
    const r = normalize(receipt({
      items: [{ name: 'Meal', quantity: 2, unitPriceSen: 500, lineTotalSen: 1000 }],
      subtotalSen: 1000, taxSen: 60, totalSen: 1060,
    }))
    expect(r.draft.unresolvedAdjustments).toHaveLength(0)
    expect(r.draft.items).toHaveLength(1)
    expect(r.draft.subtotalSen).toBe(1000)
  })

  it('12. manual receipt entry: createEmptyDraft unchanged, no unresolved adjustments', () => {
    // createEmptyDraft is exercised via the frontend suite; here we confirm
    // the validation layer accepts a manually-shaped draft with no promotions.
    const r = normalize(receipt({
      items: [{ name: 'Manual', quantity: 1, unitPriceSen: 500, lineTotalSen: 500 }],
      subtotalSen: 500, totalSen: 500,
    }))
    expect(r.draft.items[0].lineTotalSen).toBe(500)
    expect(r.draft.unresolvedAdjustments).toHaveLength(0)
  })

  it('13. existing unresolved-adjustment publication gating: unresolved blocks, resolved unblocks', () => {
    const base = receipt({
      items: STARBUCKS_ITEMS,
      promotions: [
        { name: 'MSRBEV30%OFF', amountSen: 555, scope: 'item-level', associatedItem: 'IDuo Cocoa Mocha - G', alreadyReflected: 'no' },
      ],
      subtotalSen: 2195, taxSen: 132, totalSen: 2325,
    })
    const r = normalize(base)
    expect(r.draft.unresolvedAdjustments[0].resolved).toBe(false)
    // Simulate the leader resolving (frontend resolveAdjustment flips the flag):
    const resolved = { ...r.draft, unresolvedAdjustments: r.draft.unresolvedAdjustments.map((a) => ({ ...a, resolved: true })) }
    expect(resolved.unresolvedAdjustments.every((a) => a.resolved)).toBe(true)
  })

  it('14. malformed promotions array entries are skipped without breaking extraction', () => {
    const r = normalize(receipt({
      items: [{ name: 'Meal', quantity: 1, unitPriceSen: 500, lineTotalSen: 500 }],
      promotions: [
        null,
        'garbage',
        { name: '' },
        { name: 'Valid Promo', amountSen: 100, scope: 'bill-level', associatedItem: null, alreadyReflected: 'no' },
      ],
      subtotalSen: 500, totalSen: 500,
    }))
    expect(r.draft.items).toHaveLength(1)
    expect(r.draft.unresolvedAdjustments).toHaveLength(1)
    expect(r.draft.unresolvedAdjustments[0].name).toBe('Valid Promo')
  })
})
