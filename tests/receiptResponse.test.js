// @vitest-environment node
/**
 * B04 — frontend scan-response validation tests.
 * Exercises src/utils/receiptResponse.js (the pure helper aiService uses)
 * with controlled response bodies.
 */
import { describe, expect, it } from 'vitest'
import { validateScanResponse } from '../src/utils/receiptResponse'

const validBody = {
  draft: {
    merchantName: 'Test Warung',
    currency: 'MYR',
    items: [{ name: 'Teh Ais', quantity: 1, unitPriceSen: 250, lineTotalSen: 250 }],
    subtotalSen: 250,
    taxSen: 0,
    serviceChargeSen: 0,
    discountSen: 0,
    roundingAdjustmentSen: 0,
    totalSen: 250,
    warnings: [],
  },
  calculatedTotalSen: 250,
}

describe('validateScanResponse (B04)', () => {
  it('accepts a fully valid response', () => {
    const r = validateScanResponse(validBody)
    expect(r.ok).toBe(true)
    expect(r.value.calculatedTotalSen).toBe(250)
  })

  it('accepts valid NULL totals (unknown values)', () => {
    const r = validateScanResponse({
      draft: {
        ...validBody.draft,
        subtotalSen: null,
        taxSen: null,
        serviceChargeSen: null,
        discountSen: null,
        roundingAdjustmentSen: null,
        totalSen: null,
      },
      calculatedTotalSen: null,
    })
    expect(r.ok).toBe(true)
    expect(r.value.calculatedTotalSen).toBeNull()
  })

  it('accepts valid integer totals and signed rounding', () => {
    const r = validateScanResponse({
      draft: { ...validBody.draft, roundingAdjustmentSen: -2 },
      calculatedTotalSen: 248,
    })
    expect(r.ok).toBe(true)
    expect(r.value.draft.roundingAdjustmentSen).toBe(-2)
  })

  it('accepts nullable item fields', () => {
    const r = validateScanResponse({
      draft: {
        ...validBody.draft,
        items: [{ name: 'Mystery', quantity: null, unitPriceSen: null, lineTotalSen: null }],
      },
      calculatedTotalSen: null,
    })
    expect(r.ok).toBe(true)
  })

  it('REJECTS a missing calculatedTotalSen property', () => {
    const bodyWithout = { draft: validBody.draft } // calculatedTotalSen deliberately omitted
    expect(validateScanResponse(bodyWithout).ok).toBe(false)
  })

  it('REJECTS malformed calculatedTotalSen values', () => {
    for (const bad of ['250', 250.5, -250, Number.NaN, 2 ** 53, {}]) {
      expect(validateScanResponse({ ...validBody, calculatedTotalSen: bad }).ok).toBe(false)
    }
  })

  it('REJECTS malformed drafts', () => {
    expect(validateScanResponse({ ...validBody, draft: null }).ok).toBe(false)
    expect(validateScanResponse({ ...validBody, draft: 'x' }).ok).toBe(false)
    expect(validateScanResponse({ ...validBody, draft: { ...validBody.draft, currency: 'USD' } }).ok).toBe(false)
    expect(validateScanResponse({ ...validBody, draft: { ...validBody.draft, items: 'nope' } }).ok).toBe(false)
    expect(validateScanResponse({ ...validBody, draft: { ...validBody.draft, warnings: 'nope' } }).ok).toBe(false)
    expect(validateScanResponse({ ...validBody, draft: { ...validBody.draft, merchantName: 42 } }).ok).toBe(false)
  })

  it('REJECTS malformed draft items (each field independently)', () => {
    const bad = (item) => validateScanResponse({ ...validBody, draft: { ...validBody.draft, items: [item] } })
    expect(bad({ quantity: 1, unitPriceSen: 250, lineTotalSen: 250 }).ok).toBe(false) // no name
    expect(bad({ name: '', quantity: 1, unitPriceSen: 250, lineTotalSen: 250 }).ok).toBe(false) // empty name
    expect(bad({ name: 'x'.repeat(81), quantity: 1, unitPriceSen: 250, lineTotalSen: 250 }).ok).toBe(false) // too long
    expect(bad({ name: 'T', quantity: 0, unitPriceSen: 250, lineTotalSen: 250 }).ok).toBe(false) // zero qty
    expect(bad({ name: 'T', quantity: 1.5, unitPriceSen: 250, lineTotalSen: 250 }).ok).toBe(false) // fractional
    expect(bad({ name: 'T', quantity: 1, unitPriceSen: -5, lineTotalSen: 250 }).ok).toBe(false) // negative
    expect(bad({ name: 'T', quantity: 1, unitPriceSen: 2.5, lineTotalSen: 250 }).ok).toBe(false) // non-integer sen
    expect(bad('junk').ok).toBe(false) // non-object item
  })

  it('REJECTS non-object bodies', () => {
    expect(validateScanResponse(null).ok).toBe(false)
    expect(validateScanResponse('x').ok).toBe(false)
    expect(validateScanResponse(undefined).ok).toBe(false)
  })
})
