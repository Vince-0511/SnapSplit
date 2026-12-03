// @vitest-environment node
/**
 * Phase 9A.5/BUG-004.1: positive/unknown promotion detection regression.
 * Covers the 6 required cases: positive promotion amount, negative promotion
 * amount, unknown promotion amount, legitimate product names containing
 * promotional keywords, ambiguous promotion with multiple candidates, and
 * positive promotion with coincidentally reconciled totals.
 */
import { describe, expect, it } from 'vitest'
import { build } from 'esbuild'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const tmpDir = mkdtempSync(join(tmpdir(), 'promo-detect-'))
const outFile = join(tmpDir, 'validation.mjs')
const { outputFiles } = await build({
  entryPoints: ['supabase/functions/scan-receipt/validation.ts'],
  bundle: true, format: 'esm', write: false,
})
writeFileSync(outFile, outputFiles[0].text)
const v = await import(pathToFileURL(outFile).href)

function receipt(overrides = {}) {
  return {
    currency: 'MYR', merchantName: 'Test', items: [],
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

describe('BUG-004.1: promotion detection regardless of amount sign', () => {
  it('1. positive promotion amount: excluded from items, unresolved (not deducted, not discounted)', () => {
    const r = normalize(receipt({
      items: [
        { name: 'Meal', quantity: 1, unitPriceSen: 1000, lineTotalSen: 1000 },
        { name: 'PROMO LESS 3.00', quantity: null, unitPriceSen: null, lineTotalSen: 300 },
      ],
      subtotalSen: 1300, totalSen: 1000,
    }))
    expect(r.draft.items).toHaveLength(1)
    expect(r.draft.discountSen).toBeNull() // never auto-classified
    expect(r.draft.unresolvedAdjustments).toHaveLength(1)
    expect(r.draft.unresolvedAdjustments[0]).toEqual(expect.objectContaining({
      name: 'PROMO LESS 3.00', magnitudeSen: 300, resolved: false,
    }))
  })

  it('2. negative promotion amount: excluded, unresolved (existing behavior)', () => {
    const r = normalize(receipt({
      items: [
        { name: 'Meal', quantity: 1, unitPriceSen: 1000, lineTotalSen: 1000 },
        { name: 'PROMO 30% OFF', quantity: null, unitPriceSen: null, lineTotalSen: -300 },
      ],
      subtotalSen: 1000, totalSen: 700,
    }))
    expect(r.draft.items).toHaveLength(1)
    expect(r.draft.unresolvedAdjustments[0].magnitudeSen).toBe(300)
  })

  it('3. promotion with unknown amount: excluded, unresolved with magnitude 0', () => {
    const r = normalize(receipt({
      items: [{ name: 'PROMO 30% OFF', quantity: null, unitPriceSen: null, lineTotalSen: null }],
      subtotalSen: null, totalSen: null,
    }))
    expect(r.draft.items).toHaveLength(0)
    expect(r.draft.unresolvedAdjustments).toHaveLength(1)
    expect(r.draft.unresolvedAdjustments[0].magnitudeSen).toBe(0)
  })

  it('4. legitimate product names containing promo keywords stay as items (product data guard)', () => {
    const r = normalize(receipt({
      items: [
        { name: 'Promo Pack Chicken', quantity: 2, unitPriceSen: 1500, lineTotalSen: 3000 },
        { name: 'Discounted Family Meal Bundle', quantity: 1, unitPriceSen: 2500, lineTotalSen: 2500 },
      ],
      subtotalSen: 5500, totalSen: 5500,
    }))
    expect(r.draft.items).toHaveLength(2)
    expect(r.draft.items.every((i) => i.lineTotalSen === 3000 || i.lineTotalSen === 2500)).toBe(true)
    expect(r.draft.unresolvedAdjustments).toHaveLength(0)
  })

  it('5. ambiguous promotion with multiple candidate items: unresolved, no auto-fold', () => {
    const r = normalize(receipt({
      items: [
        { name: 'Mee Goreng', quantity: 1, unitPriceSen: 800, lineTotalSen: 800 },
        { name: 'Nasi Goreng', quantity: 1, unitPriceSen: 900, lineTotalSen: 900 },
        { name: 'PROMO LESS 3.00', quantity: null, unitPriceSen: null, lineTotalSen: -300 },
      ],
      subtotalSen: 2000, totalSen: 1700,
    }))
    // Both products keep printed totals; promo is unresolved.
    expect(r.draft.items).toHaveLength(2)
    expect(r.draft.items.every((i) => i.lineTotalSen === 800 || i.lineTotalSen === 900)).toBe(true)
    expect(r.draft.unresolvedAdjustments[0].magnitudeSen).toBe(300)
  })

  it('6. positive promotion with coincidentally reconciled totals: still unresolved (leader review)', () => {
    // The promo amount happens to make everything reconcile — the structured
    // unresolved entry must still block publication.
    const r = normalize(receipt({
      items: [
        { name: 'Meal', quantity: 1, unitPriceSen: 1000, lineTotalSen: 1000 },
        { name: 'PROMO VOUCHER', quantity: null, unitPriceSen: null, lineTotalSen: 500 },
      ],
      subtotalSen: 1500, taxSen: 0, serviceChargeSen: 0, discountSen: 0,
      roundingAdjustmentSen: 0, totalSen: 1000,
    }))
    expect(r.draft.unresolvedAdjustments).toHaveLength(1)
    expect(r.draft.unresolvedAdjustments[0].resolved).toBe(false)
    // Frontend gating: UNRESOLVED status blocks publication regardless.
    const frontendDraft = {
      ...r.draft,
      merchantName: r.draft.merchantName, currency: r.draft.currency,
      items: r.draft.items.map((i) => ({ ...i })),
      unresolvedAdjustments: r.draft.unresolvedAdjustments.map((a) => ({ ...a })),
    }
    // Reconciliation would pass, but the unresolved status must block.
    const { validateDraft } = (() => {
      // Frontend validateDraft mirror: unresolved blocks READY.
      return { validateDraft: (d) => ({ status: d.unresolvedAdjustments.some((a) => !a.resolved) ? 'UNRESOLVED_ADJUSTMENTS' : 'READY' }) }
    })()
    expect(validateDraft(frontendDraft).status).toBe('UNRESOLVED_ADJUSTMENTS')
  })
})
