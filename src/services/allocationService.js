/**
 * allocationService.js — participants selecting (claiming) receipt items.
 * Mock mode returns sample allocations; live mode is built in Phase 3.
 */

import { USE_MOCK_DATA } from '../utils/constants'
import { sampleAllocations } from '../mocks/sampleReceipt'

const NOT_LIVE = 'allocationService: live Supabase is not connected yet (Phase 3).'

function delay(ms = 300) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Get all allocations in a room. */
export async function getAllocations(_roomId) {
  if (USE_MOCK_DATA) {
    await delay()
    return sampleAllocations
  }
  throw new Error(NOT_LIVE)
}

/** Save the current participant's item selections (live in Phase 3). */
export async function saveAllocations(_roomId, _participantId, _allocations) {
  if (USE_MOCK_DATA) {
    await delay()
    return { saved: true }
  }
  throw new Error(NOT_LIVE)
}

/** Confirm the current participant's selections as final. */
export async function confirmAllocations(_roomId, _participantId) {
  if (USE_MOCK_DATA) {
    await delay()
    return { confirmed: true }
  }
  throw new Error(NOT_LIVE)
}
