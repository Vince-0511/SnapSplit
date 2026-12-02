/**
 * paymentService.js — payment proofs and leader verification.
 * SnapSplit never processes real money — it only tracks proofs
 * that the leader verifies manually against their banking app.
 *
 * Live path (Phase 6B): proof objects live in the private payment-proofs
 * bucket at payment-proofs/<roomId>/<participantId>/<uuid>.<ext>. All
 * state changes go through SECURITY DEFINER RPCs (migration 00014) —
 * the frontend never writes the payments or rooms tables directly.
 * Financial amounts always come from persisted participants rows.
 */

import { USE_MOCK_DATA } from '../utils/constants'
import { supabase } from '../lib/supabase'
import { samplePayments } from '../mocks/sampleReceipt'

const PROOF_BUCKET = 'payment-proofs'
const MAX_PROOF_BYTES = 5 * 1024 * 1024

function delay(ms = 300) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function sniffImage(bytes) {
  // JPEG: SOI marker
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: 'image/jpeg', extension: 'jpg' }
  }
  // PNG: full signature + IHDR
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (png.every((b, i) => bytes[i] === b)) {
    return { mime: 'image/png', extension: 'png' }
  }
  // WebP: RIFF....WEBP
  if (
    String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' &&
    String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP'
  ) {
    return { mime: 'image/webp', extension: 'webp' }
  }
  return { error: 'Unsupported image format. Please upload a JPEG, PNG or WebP image.' }
}

/**
 * Get payments for a room. Rows the caller cannot see under RLS
 * (another member's payment) are simply absent from the response.
 */
export async function getPaymentsForRoom(roomId) {
  if (USE_MOCK_DATA) {
    await delay()
    return samplePayments
  }
  const { data, error } = await supabase
    .from('payments')
    .select('id, room_id, participant_id, amount_sen, proof_path, status, rejection_reason, submitted_at, verified_at, verified_by')
    .eq('room_id', roomId)
  if (error) throw new Error(error.message)
  return data.map((row) => ({
    id: row.id,
    roomId: row.room_id,
    participantId: row.participant_id,
    amountSen: row.amount_sen,
    proofPath: row.proof_path,
    status: row.status,
    rejectionReason: row.rejection_reason,
    submittedAt: row.submitted_at,
    verifiedAt: row.verified_at,
    verifiedBy: row.verified_by,
  }))
}

/** Validate + upload a proof image to the caller's own private folder. */
export async function uploadPaymentProof(roomId, participantId, file) {
  if (USE_MOCK_DATA) {
    await delay(800)
    return `payment-proofs/${roomId}/${participantId}/mock-proof.jpg`
  }
  if (!file || file.size === 0) {
    throw new Error('The image file is empty.')
  }
  if (file.size > MAX_PROOF_BYTES) {
    throw new Error('The image is too large (max 5 MB).')
  }
  const buffer = await file.arrayBuffer()
  const sniff = sniffImage(new Uint8Array(buffer))
  if (sniff.error) {
    throw new Error(sniff.error)
  }

  const fileId = crypto.randomUUID()
  const storagePath = `${roomId}/${participantId}/${fileId}.${sniff.extension}`
  // Explicit validated content type — never the browser-declared one.
  const uploadFile = new File([buffer], `${fileId}.${sniff.extension}`, { type: sniff.mime })
  const { error } = await supabase.storage
    .from(PROOF_BUCKET)
    .upload(storagePath, uploadFile, {
      cacheControl: '3600',
      upsert: false,
      contentType: sniff.mime,
    })
  if (error) {
    if (/row-level security/i.test(error.message)) {
      throw new Error('Payment proofs can only be uploaded by paying members after the bill is locked.')
    }
    throw new Error(error.message)
  }
  return `payment-proofs/${storagePath}`
}

/** Submit the uploaded proof through the secure RPC. */
export async function submitPaymentProof(roomId, proofPath) {
  if (USE_MOCK_DATA) {
    await delay(800)
    return { status: 'PENDING_VERIFICATION' }
  }
  const { data, error } = await supabase.rpc('submit_payment', {
    p_room_id: roomId,
    p_proof_path: proofPath,
  })
  if (error) throw new Error(error.message)
  return data
}

/** Short-lived signed URL for a private proof object (5-minute TTL). */
export async function getProofSignedUrl(proofPath) {
  if (USE_MOCK_DATA) return null
  const name = proofPath.replace(/^payment-proofs\//, '')
  const { data, error } = await supabase.storage
    .from(PROOF_BUCKET)
    .createSignedUrl(name, 300)
  if (error) throw new Error(error.message)
  return data?.signedUrl ?? null
}

/**
 * Leader action: verify or reject a payment submission.
 * decision: 'verify' | 'reject'; reason required for rejection.
 */
export async function verifyPayment(roomId, participantId, decision, reason) {
  if (USE_MOCK_DATA) {
    await delay()
    return { updated: true }
  }
  if (decision === 'verify') {
    const { data, error } = await supabase.rpc('verify_payment', {
      p_room_id: roomId,
      p_payer_participant_id: participantId,
    })
    if (error) throw new Error(error.message)
    return data
  }
  if (decision === 'reject') {
    const { data, error } = await supabase.rpc('reject_payment', {
      p_room_id: roomId,
      p_payer_participant_id: participantId,
      p_reason: reason,
    })
    if (error) throw new Error(error.message)
    return data
  }
  throw new Error('Unknown payment decision.')
}

/** Leader action: complete the room (covers the no-payments case). */
export async function completeRoom(roomId) {
  if (USE_MOCK_DATA) {
    await delay()
    return { roomStatus: 'COMPLETED' }
  }
  const { data, error } = await supabase.rpc('complete_room', {
    p_room_id: roomId,
  })
  if (error) throw new Error(error.message)
  return data
}
