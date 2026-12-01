/**
 * aiService.js — talking to the receipt-extraction Edge Function.
 *
 * SECURITY: the Gemini API key stays server-side (Supabase Secrets).
 * This service only ever calls OUR Edge Function, never Gemini directly.
 * Mock mode returns a canned extraction; live mode is wired in Phase 4.
 */

import { USE_MOCK_DATA } from '../utils/constants'
import { sampleReceipt, sampleReceiptItems } from '../mocks/sampleReceipt'

const NOT_LIVE = 'aiService: the scan-receipt Edge Function is not deployed yet (Phase 4).'

function delay(ms = 1200) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Send a receipt image for AI extraction.
 * Returns the same schema the Gemini response uses — see docs/DATA_CONTRACT.md
 * (planned): merchantName, currency, items[], subtotalSen, taxSen,
 * serviceChargeSen, discountSen, roundingAdjustmentSen, totalSen, warnings[].
 */
export async function extractReceipt(_imageFile) {
  if (USE_MOCK_DATA) {
    await delay()
    return {
      merchantName: sampleReceipt.merchantName,
      currency: sampleReceipt.currency,
      items: sampleReceiptItems.map(({ name, quantity, unitPriceSen, lineTotalSen }) => ({
        name, quantity, unitPriceSen, lineTotalSen,
      })),
      subtotalSen: sampleReceipt.subtotalSen,
      taxSen: sampleReceipt.taxSen,
      serviceChargeSen: sampleReceipt.serviceChargeSen,
      discountSen: sampleReceipt.discountSen,
      roundingAdjustmentSen: sampleReceipt.roundingAdjustmentSen,
      totalSen: sampleReceipt.totalSen,
      warnings: ['Mock extraction — connect the live Edge Function for real recognition.'],
    }
  }
  throw new Error(NOT_LIVE)
}
