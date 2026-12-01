/**
 * paymentService.js — payment proofs and leader verification.
 * Mock mode returns sample payments; live mode is built in Phase 3+.
 * NOTE: SnapSplit never processes real money — it only tracks proofs
 * that the leader verifies manually against their banking app.
 */

import { USE_MOCK_DATA } from '../utils/constants'
import { samplePayments } from '../mocks/sampleReceipt'

const NOT_LIVE = 'paymentService: live Supabase is not connected yet (Phase 3).'

function delay(ms = 300) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Get payments for a room. */
export async function getPaymentsForRoom(_roomId) {
  if (USE_MOCK_DATA) {
    await delay()
    return samplePayments
  }
  throw new Error(NOT_LIVE)
}

/** Submit a payment proof image for the current participant. */
export async function submitPaymentProof(_roomId, _participantId, _file) {
  if (USE_MOCK_DATA) {
    await delay(800)
    return { status: 'PENDING_VERIFICATION' }
  }
  throw new Error(NOT_LIVE)
}

/** Leader action: verify or reject a payment submission. */
export async function verifyPayment(_roomId, _paymentId, _decision) {
  if (USE_MOCK_DATA) {
    await delay()
    return { updated: true }
  }
  throw new Error(NOT_LIVE)
}
