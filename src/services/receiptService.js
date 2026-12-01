/**
 * receiptService.js — uploading receipts and reading receipt data.
 * Mock mode returns sample data; live mode is built in Phase 3/4.
 */

import { USE_MOCK_DATA } from '../utils/constants'
import { sampleReceipt, sampleReceiptItems } from '../mocks/sampleReceipt'

const NOT_LIVE = 'receiptService: live Supabase is not connected yet (Phase 3).'

function delay(ms = 300) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Get the active receipt for a room (null when none published yet). */
export async function getReceiptForRoom(_roomId) {
  if (USE_MOCK_DATA) {
    await delay()
    return sampleReceipt
  }
  throw new Error(NOT_LIVE)
}

/** Get the line items of a receipt. */
export async function getReceiptItems(_receiptId) {
  if (USE_MOCK_DATA) {
    await delay()
    return sampleReceiptItems
  }
  throw new Error(NOT_LIVE)
}

/** Upload a receipt image and start AI extraction (live in Phase 4). */
export async function uploadReceiptImage(_roomId, _file) {
  if (USE_MOCK_DATA) {
    await delay(800)
    return { imagePath: 'mock/receipt.jpg' }
  }
  throw new Error(NOT_LIVE)
}

/** Save the leader-reviewed receipt and publish it to the room (live in Phase 3). */
export async function publishReceipt(_roomId, _reviewedReceipt) {
  if (USE_MOCK_DATA) {
    await delay()
    return { ...sampleReceipt, status: 'published' }
  }
  throw new Error(NOT_LIVE)
}
