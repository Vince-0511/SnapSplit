/**
 * receiptService.js — uploading receipts and reading receipt data.
 * Mock mode returns sample data; live mode is built in Phase 3/4.
 */

import { USE_MOCK_DATA } from '../utils/constants'
import { supabase } from '../lib/supabase'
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

/**
 * B05: content-signature → validated MIME + canonical extension map.
 * The filename is never trusted; HEIC/HEIF conversion remains Phase 4B and
 * is rejected here until then.
 */
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024 // matches the Edge Function limit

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
  // HEIC/HEIF: brands at offset 8 — rejected until Phase 4B conversion exists
  const brand = String.fromCharCode(...bytes.slice(8, 12))
  if (brand === 'heic' || brand === 'heix' || brand === 'mif1' || brand === 'heif') {
    return { error: 'HEIC photos are not supported yet — please convert to JPEG in your photo app (iPhone: Settings → Camera → Formats → Most Compatible).' }
  }
  return { error: 'Unsupported image format. Please upload a JPEG, PNG or WebP photo of the receipt.' }
}

/**
 * Upload a receipt image to the room's private receipts bucket.
 * Live path (Phase 4A): path format receipts/<roomId>/<uuid>.<ext> — the
 * storage RLS policy verifies leader access. Returns the full path.
 */
export async function uploadReceiptImage(roomId, file) {
  if (USE_MOCK_DATA) {
    await delay(800)
    return { imagePath: `receipts/${roomId}/mock-receipt.jpg` }
  }
  // B05: size and content validation BEFORE any storage call.
  if (!file || file.size === 0) {
    throw new Error('The image file is empty.')
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error('The image is too large (max 5 MB).')
  }
  const buffer = await file.arrayBuffer()
  const sniff = sniffImage(new Uint8Array(buffer))
  if (sniff.error) {
    throw new Error(sniff.error)
  }

  const fileId = crypto.randomUUID()
  const storagePath = `${roomId}/${fileId}.${sniff.extension}`
  // Explicit validated content type — never the browser-declared one.
  const uploadFile = new File([buffer], `${fileId}.${sniff.extension}`, { type: sniff.mime })
  const { error } = await supabase.storage
    .from('receipts')
    .upload(storagePath, uploadFile, {
      cacheControl: '3600',
      upsert: false,
      contentType: sniff.mime,
    })
  if (error) {
    if (/row-level security/i.test(error.message)) {
      throw new Error('Only the room leader can upload the receipt.')
    }
    throw new Error('The receipt image could not be uploaded. Please try again.', { cause: error })
  }
  return { imagePath: `receipts/${storagePath}` }
}

/** Save the leader-reviewed receipt and publish it to the room (live in Phase 3). */
export async function publishReceipt(_roomId, _reviewedReceipt) {
  if (USE_MOCK_DATA) {
    await delay()
    return { ...sampleReceipt, status: 'published' }
  }
  throw new Error(NOT_LIVE)
}
