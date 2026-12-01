/**
 * receiptImage.js — client-side receipt image validation + preparation.
 * Reuses the same content-signature rules as the Edge Function so invalid
 * files are rejected BEFORE upload.
 *
 * HEIC/HEIF policy (Phase 4B decision):
 *   Native browser decode is attempted for ALL images (Safari can decode
 *   HEIC natively via createImageBitmap + canvas → JPEG re-encode).
 *   If decoding fails for a HEIC/HEIF file, we show actionable instructions
 *   instead of adding heic2any (2.7 MB unpacked / ~700 KB gzip — a large
 *   cost for every user to cover a minority case; revisit if needed).
 */

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024 // 5 MB — matches Edge Function

/** Content-signature sniffing — never trust the browser-declared MIME. */
function sniffMime(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (png.every((b, i) => bytes[i] === b)) return 'image/png'
  if (
    String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' &&
    String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP'
  ) {
    return 'image/webp'
  }
  // HEIC/HEIF ISO container brands
  const brand = String.fromCharCode(...bytes.slice(8, 12))
  if (['heic', 'heix', 'mif1', 'heif'].includes(brand)) return 'image/heic'
  return null
}

export const RECEIPT_IMAGE_RULES = 'Accepted formats: JPEG, PNG or WebP photos, up to 5 MB.'

/**
 * Validate a selected image file. Returns { ok, file, mime, needsConvert }
 * or { ok: false, error } — the returned file is always an upload-safe
 * JPEG/PNG/WebP (HEIC is re-encoded through canvas when the browser can
 * decode it; otherwise an actionable error is returned).
 */
export async function prepareReceiptImage(file) {
  if (!file) return { ok: false, error: 'Please choose a receipt photo first.' }
  if (file.size === 0) return { ok: false, error: 'The image file is empty.' }
  if (file.size > MAX_IMAGE_BYTES) {
    return { ok: false, error: 'The image is too large (max 5 MB). Please choose a smaller photo.' }
  }

  const buffer = await file.arrayBuffer()
  const bytes = new Uint8Array(buffer)
  const sniffed = sniffMime(bytes)
  if (!sniffed) {
    return { ok: false, error: `Unsupported image format. ${RECEIPT_IMAGE_RULES}` }
  }
  if (sniffed !== 'image/heic') {
    return { ok: true, file, mime: sniffed, needsConvert: false }
  }

  // HEIC/HEIF: try native decode → re-encode as JPEG.
  try {
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/heic' }))
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    canvas.getContext('2d').drawImage(bitmap, 0, 0)
    const blob = await new Promise((resolve, reject) =>
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('canvas encode failed'))),
        'image/jpeg',
        0.92,
      ),
    )
    bitmap.close()
    if (blob.size > MAX_IMAGE_BYTES) {
      return { ok: false, error: 'The converted image is too large (max 5 MB).' }
    }
    const jpegFile = new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' })
    return { ok: true, file: jpegFile, mime: 'image/jpeg', needsConvert: true }
  } catch {
    return {
      ok: false,
      error:
        'This is an HEIC photo (common on iPhones). Your browser cannot convert it — please switch your camera to "Most Compatible" (Settings → Camera → Formats) or convert the photo to JPEG before uploading.',
    }
  }
}

/** Object-URL lifecycle helper: create now, revoke on demand. */
export function createPreviewUrl(file) {
  return URL.createObjectURL(file)
}

export function revokePreviewUrl(url) {
  if (url) URL.revokeObjectURL(url)
}
