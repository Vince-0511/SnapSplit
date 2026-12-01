/**
 * aiService.js — talking to the receipt-extraction Edge Function.
 *
 * SECURITY: the Gemini API key stays server-side (Supabase Secrets).
 * This service only ever calls OUR Edge Function, never Gemini directly.
 * Mock mode returns a canned extraction; live mode calls `scan-receipt`
 * (Phase 4A) — a live failure ALWAYS throws, never falls back to mocks.
 */

import { USE_MOCK_DATA } from '../utils/constants'
import { supabase } from '../lib/supabase'
import { validateScanResponse } from '../utils/receiptResponse'
import { sampleReceipt, sampleReceiptItems } from '../mocks/sampleReceipt'

function delay(ms = 1200) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Send a receipt image for AI extraction (leader-only, enforced server-side).
 * @param {File} imageFile   validated image (JPEG/PNG/WebP, ≤5 MB)
 * @param {string} roomId    the leader's room id
 * @param {string} imagePath storage path returned by receiptService.uploadReceiptImage
 * @returns {{ draft: object, calculatedTotalSen: number|null }}
 *   draft matches docs/DATA_CONTRACT.md (integer sen; null = unknown).
 */
export async function extractReceipt(imageFile, roomId, imagePath) {
  if (USE_MOCK_DATA) {
    await delay()
    return {
      draft: {
        merchantName: sampleReceipt.merchantName,
        currency: 'MYR',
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
      },
      calculatedTotalSen: sampleReceipt.totalSen,
    }
  }
  if (!imageFile || !roomId || !imagePath) {
    throw new Error('Missing image, room or upload reference for the scan.')
  }

  const { data: sessionData } = await supabase.auth.getSession()
  const token = sessionData?.session?.access_token
  if (!token) {
    throw new Error('Please sign in before scanning a receipt.')
  }

  const functionUrl = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/scan-receipt`
  const controller = new AbortController()
  // C10: bounded frontend timeout (matches the function's 30 s provider
  // limit plus processing headroom).
  const timer = setTimeout(() => controller.abort(), 45_000)
  let response
  try {
    response = await fetch(functionUrl, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ roomId, imagePath }),
      signal: controller.signal,
    })
  } catch (err) {
    clearTimeout(timer)
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('The receipt scan took too long. Please try again.', { cause: err })
    }
    throw new Error('Could not reach the receipt scanner. Check your connection and try again.', { cause: err })
  }

  let body
  try {
    body = await response.json()
  } catch (err) {
    clearTimeout(timer)
    throw new Error('The receipt scanner returned an unreadable response. Please try again.', { cause: err })
  }

  if (response.status === 429) {
    clearTimeout(timer)
    throw new Error(body?.error ?? 'Scan limit reached. Please wait before scanning again.')
  }
  if (!response.ok) {
    clearTimeout(timer)
    // C10: preserve the server's actionable message.
    throw new Error(body?.error ?? 'The receipt scanner returned an error. Please try again.')
  }
  clearTimeout(timer)

  // B04 (corrected): validate the success contract via the pure helper —
  // malformed 200s are rejected, never returned as null/invalid data.
  const validated = validateScanResponse(body)
  if (!validated.ok) {
    throw new Error(validated.error)
  }
  return validated.value // { draft, calculatedTotalSen }
}
