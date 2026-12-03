/**
 * validation.ts — pure validation + reconciliation logic for scan-receipt.
 * No I/O, no Deno-specific APIs: unit-testable with plain Node/Deno.
 */

/** Request contract for the Edge Function. */
export interface ScanRequest {
  roomId: string
  imagePath: string
}

/** Structured extraction contract (see docs/DATA_CONTRACT.md). */
export interface ReceiptItemDraft {
  name: string
  quantity: number | null
  unitPriceSen: number | null
  lineTotalSen: number | null
}

export interface ReceiptDraft {
  merchantName: string | null
  currency: 'MYR'
  items: ReceiptItemDraft[]
  subtotalSen: number | null
  taxSen: number | null
  serviceChargeSen: number | null
  discountSen: number | null
  roundingAdjustmentSen: number | null
  totalSen: number | null
  warnings: string[]
}

export interface ReconciliationResult {
  calculatedTotalSen: number | null
  warnings: string[]
}

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024 // 5 MB function limit (bucket allows 10 MB)

// ---------------------------------------------------------------------------
// C01: chunked Base64 encoding — btoa(String.fromCharCode(...bytes)) throws
// "too many arguments" for multi-MB images. Slices never exceed ~32k bytes.
// ---------------------------------------------------------------------------
export function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000 // 32768 bytes — safely below the argument limit
  let binary = ''
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(binary)
}

/** Frontend upload extensions allowed by the strict path contract (C07). */
export const ALLOWED_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp'])

// ---------------------------------------------------------------------------
// C08: image validation — signature + minimum structural length checks.
// NOTE: this is format identification, NOT full decoding or complete
// corruption detection; only a real decoder can prove an image renders.
// ---------------------------------------------------------------------------
const MIN_IMAGE_BYTES = 64 // smaller than any valid JPEG/PNG/WebP

/**
 * Validate image content by magic bytes (never trust MIME/extension).
 * Frontend should derive the extension from the VALIDATED mime type, not the
 * raw filename (see receiptService.uploadReceiptImage).
 */
export function validateImage(bytes: Uint8Array): { ok: true; mime: string; extension: string } | { ok: false; error: string } {
  if (bytes.length === 0) {
    return { ok: false, error: 'The image file is empty.' }
  }
  if (bytes.length < MIN_IMAGE_BYTES) {
    return { ok: false, error: 'The image file is too small to be a valid photo.' }
  }
  if (bytes.length > MAX_IMAGE_BYTES) {
    return { ok: false, error: 'The image is too large (max 5 MB).' }
  }

  // JPEG: SOI marker (FF D8 FF) — third byte varies by APP segment.
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { ok: true, mime: 'image/jpeg', extension: 'jpg' }
  }

  // PNG: full 8-byte signature + IHDR chunk.
  const pngSig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (pngSig.every((b, i) => bytes[i] === b)) {
    const ihdr = [0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]
    if (ihdr.every((b, i) => bytes[8 + i] === b)) {
      return { ok: true, mime: 'image/png', extension: 'png' }
    }
    return { ok: false, error: 'The image file appears corrupted (invalid PNG header).' }
  }

  // WebP: 'RIFF' + size + 'WEBP'.
  if (String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF') {
    if (String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') {
      // B07 (corrected): RIFF size is UNSIGNED little-endian and counts bytes
      // AFTER the 8-byte RIFF header. Declared length LARGER than the actual
      // remaining bytes means the file is truncated; trailing bytes beyond
      // the declared size are tolerated (common in the wild).
      const riffSize =
        ((bytes[4] | (bytes[5] << 8) | (bytes[6] << 16) | (bytes[7] << 24)) >>> 0)
      if (riffSize > bytes.length - 8) {
        return { ok: false, error: 'The image file appears truncated (invalid WebP size).' }
      }
      return { ok: true, mime: 'image/webp', extension: 'webp' }
    }
    return { ok: false, error: 'Unsupported image format. Please upload a JPEG, PNG or WebP photo of the receipt.' }
  }

  return {
    ok: false,
    error: 'Unsupported image format. Please upload a JPEG, PNG or WebP photo of the receipt.',
  }
}

/** Strict UUID check (defensive; path segments must be uuids). */
export function isUuid(value: string | undefined | null): value is string {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  )
}

/**
 * C07: strict canonical path — exactly
 * `receipts/<room UUID>/<file UUID>.<allowed extension>`
 */
export function validateImagePath(
  imagePath: string,
  roomId: string,
): { ok: true } | { ok: false; error: string } {
  // B08: reject percent-encoding outright (canonical paths never contain it)
  // and decode defensively — decodeURIComponent throws on malformed sequences
  // like '%2G', so wrap it.
  if (imagePath.includes('%')) {
    return { ok: false, error: 'Invalid image path structure.' }
  }
  try {
    if (imagePath !== decodeURIComponent(imagePath)) {
      return { ok: false, error: 'Invalid image path structure.' }
    }
  } catch {
    return { ok: false, error: 'Invalid image path structure.' } // malformed escape
  }
  if (!/^[A-Za-z0-9/._-]+$/.test(imagePath)) {
    return { ok: false, error: 'Invalid image path structure.' }
  }
  const segments = imagePath.split('/')
  if (segments.length !== 3) {
    return { ok: false, error: 'Invalid image path structure.' }
  }
  const [bucket, roomSegment, fileName] = segments
  if (bucket !== 'receipts') {
    return { ok: false, error: 'Invalid image path structure.' }
  }
  if (roomSegment !== roomId) {
    return { ok: false, error: 'Image does not belong to this room.' }
  }
  const dot = fileName.lastIndexOf('.')
  if (dot <= 0) {
    return { ok: false, error: 'Invalid image path structure.' }
  }
  const name = fileName.slice(0, dot)
  const extension = fileName.slice(dot + 1).toLowerCase()
  if (!isUuid(name) || !ALLOWED_EXTENSIONS.has(extension)) {
    return { ok: false, error: 'Invalid image path structure.' }
  }
  return { ok: true }
}

/** Validate the request body. */
export function parseScanRequest(body: unknown): { ok: true; value: ScanRequest } | { ok: false; error: string } {
  if (typeof body !== 'object' || body === null) {
    return { ok: false, error: 'Invalid request body.' }
  }
  const { roomId, imagePath } = body as Record<string, unknown>
  if (typeof roomId !== 'string' || !isUuid(roomId)) {
    return { ok: false, error: 'Invalid roomId.' }
  }
  if (typeof imagePath !== 'string' || imagePath.length === 0 || imagePath.length > 256) {
    return { ok: false, error: 'Invalid imagePath.' }
  }
  if (imagePath.includes('..') || imagePath.startsWith('http')) {
    return { ok: false, error: 'Invalid imagePath.' }
  }
  const pathResult = validateImagePath(imagePath, roomId)
  if (!pathResult.ok) return pathResult
  return { ok: true, value: { roomId, imagePath } }
}

/**
 * C03: Bearer header format validation — `Bearer <three-part JWT>`.
 * Returns the token, or null when the header is absent/malformed.
 */
export function extractBearerToken(header: string | null): string | null {
  if (!header) return null
  const match = /^Bearer\s+([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(header.trim())
  return match ? match[1] : null
}

// ---------------------------------------------------------------------------
// Gemini response validation
// ---------------------------------------------------------------------------

const MAX_INT = 2_000_000_000 // ~RM 20 million in sen — far beyond real receipts
// C05: quantities bounded so quantity × unitPriceSen can never overflow
// (MAX_QUANTITY × MAX_INT stays far below Number.MAX_SAFE_INTEGER).
const MAX_QUANTITY = 1_000
const MAX_ITEM_LINES = 100

function validateIntegerSen(value: unknown, { allowNegative = false } = {}): number | null | 'INVALID' {
  if (value === null || value === undefined) return null
  if (typeof value !== 'number' || !Number.isInteger(value)) return 'INVALID'
  if (!allowNegative && value < 0) return 'INVALID'
  if (Math.abs(value) > MAX_INT) return 'INVALID'
  return value
}

/** C05: quantities are POSITIVE integers or null — zero is invalid. */
function validateQuantity(value: unknown): number | null | 'INVALID' {
  if (value === null || value === undefined) return null
  if (typeof value !== 'number' || !Number.isInteger(value)) return 'INVALID'
  if (value <= 0) return 'INVALID'
  if (value > MAX_QUANTITY) return 'INVALID'
  return value
}

function sanitizeItemName(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > 80) return null
  return trimmed
}

/** Validate and normalize the model's JSON output into the ReceiptDraft contract. */
export function validateGeminiOutput(parsed: unknown): { ok: true; draft: ReceiptDraft; warnings: string[] } | { ok: false; error: string } {
  if (typeof parsed !== 'object' || parsed === null) {
    return { ok: false, error: 'AI response was not a valid object.' }
  }
  const raw = parsed as Record<string, unknown>
  const warnings: string[] = Array.isArray(raw.warnings)
    ? (raw.warnings.filter((w) => typeof w === 'string' && w.length <= 300) as string[])
    : []

  // C12: unknown currency is never relabelled as MYR — reject instead.
  if (raw.currency !== 'MYR') {
    return {
      ok: false,
      error:
        raw.currency && typeof raw.currency === 'string'
          ? `Unsupported currency (${raw.currency}). SnapSplit currently supports Malaysian Ringgit receipts only.`
          : 'The receipt currency could not be identified.',
    }
  }

  const merchantName =
    typeof raw.merchantName === 'string' && raw.merchantName.trim().length > 0 && raw.merchantName.length <= 80
      ? raw.merchantName.trim()
      : null

  const rawItems = Array.isArray(raw.items) ? raw.items : null
  if (rawItems === null) {
    return { ok: false, error: 'AI response had no valid item list.' }
  }

  const items: ReceiptItemDraft[] = []
  let droppedLines = 0
  // Phase 9A (BUG-004): promotion-line normalization. Negative amounts in the
  // model output are promotion/void candidates and are NEVER automatically
  // classified as bill-level discounts: a promotion-like name alone is not
  // sufficient evidence of bill-level scope (the association may be
  // item-level or unknown). Every negative line becomes an UNRESOLVED
  // adjustment: excluded from items, with an actionable warning naming the
  // likely type and requiring explicit leader resolution before publication
  // (the leader enters the discount amount or adjusts the affected item's
  // line total). Normalization is idempotent — already-normalized drafts
  // contain no negative lines. discountSen keeps only what the model itself
  // classified as bill-level; unresolved adjustments block publication via
  // the leader's review even when remaining values reconcile.
  const PROMOTION_NAME_RE = /(PROMO|\bOFF\b|LESS|VOUCHER|DISCOUNT|REWARD|VOID|REFUND|COUPON)/i
  let unresolvedLines = 0
  for (const entry of rawItems.slice(0, MAX_ITEM_LINES)) {
    if (typeof entry !== 'object' || entry === null) {
      droppedLines += 1
      continue
    }
    const e = entry as Record<string, unknown>
    const name = sanitizeItemName(e.name)
    if (name === null) {
      droppedLines += 1 // never discard silently — count and warn
      continue
    }

    // Payment/change lines (name-marked, no quantity) are never items.
    if (/^(CASH|CHANGE|TENDER|CARD|VISA|MASTERCARD|AMEX|WALLET|QR PAY|CREDIT|DEBIT)\b/i.test(name) &&
        (e.quantity === undefined || e.quantity === null)) {
      warnings.push(`Payment line "${name}" excluded from claimable items.`)
      continue
    }

    // Negative line/amount → promotion candidate (never an item).
    const rawLine = e.lineTotalSen
    const rawUnit = e.unitPriceSen
    const negativeLine = typeof rawLine === 'number' && rawLine < 0
    const negativeUnit = typeof rawUnit === 'number' && rawUnit < 0
    if (negativeLine || negativeUnit) {
      const magnitude = Math.abs(
        typeof rawLine === 'number' && rawLine < 0 ? rawLine : (rawUnit as number),
      )
      unresolvedLines += 1
      const likelyType = PROMOTION_NAME_RE.test(name)
        ? 'likely a promotion or discount — if item-level, adjust the affected product line total; if bill-level, enter it in the discount field'
        : 'unclassified — confirm whether it is a product adjustment or a bill-level discount'
      warnings.push(
        `Unresolved adjustment "${name}" (−RM${(magnitude / 100).toFixed(2)}), ${likelyType}. Resolve manually before publishing.`,
      )
      continue
    }

    // C06: validate fields INDEPENDENTLY — preserve every valid value.
    const quantity = validateQuantity(e.quantity)
    const unitPriceSen = validateIntegerSen(e.unitPriceSen)
    const lineTotalSen = validateIntegerSen(e.lineTotalSen)

    const fieldWarnings: string[] = []
    if (quantity === 'INVALID') fieldWarnings.push('quantity')
    if (unitPriceSen === 'INVALID') fieldWarnings.push('unit price')
    if (lineTotalSen === 'INVALID') fieldWarnings.push('line total')

    if (fieldWarnings.length > 0) {
      warnings.push(`Item "${name}" had an invalid ${fieldWarnings.join(' and ')} — please review it manually.`)
    }
    items.push({
      name,
      quantity: quantity === 'INVALID' ? null : quantity,
      unitPriceSen: unitPriceSen === 'INVALID' ? null : unitPriceSen,
      lineTotalSen: lineTotalSen === 'INVALID' ? null : lineTotalSen,
    })
  }

  const subtotalSen = validateIntegerSen(raw.subtotalSen)
  const taxSen = validateIntegerSen(raw.taxSen)
  const serviceChargeSen = validateIntegerSen(raw.serviceChargeSen)
  const discountSen = validateIntegerSen(raw.discountSen)
  const roundingAdjustmentSen = validateIntegerSen(raw.roundingAdjustmentSen, { allowNegative: true })
  const totalSen = validateIntegerSen(raw.totalSen)

  const anyInvalid =
    subtotalSen === 'INVALID' || taxSen === 'INVALID' || serviceChargeSen === 'INVALID' ||
    discountSen === 'INVALID' || roundingAdjustmentSen === 'INVALID' || totalSen === 'INVALID'

  if (anyInvalid) {
    return { ok: false, error: 'AI response contained invalid monetary values.' }
  }

  if (droppedLines > 0) {
    warnings.push(
      `${droppedLines} receipt line(s) could not be read reliably and were not extracted — please check them against the photo.`,
    )
  }
  if (rawItems.length > MAX_ITEM_LINES) {
    warnings.push(`The receipt has more than ${MAX_ITEM_LINES} lines — only the first ${MAX_ITEM_LINES} were extracted; please verify.`)
  }
  if (items.length === 0) {
    warnings.push('No readable items were found on this receipt — please enter them manually.')
  }

  if (unresolvedLines > 0) {
    warnings.push(
      `${unresolvedLines} unresolved adjustment line(s) excluded from claimable items — resolve each manually (discount field or item line totals) before publishing.`,
    )
  }

  return {
    ok: true,
    draft: {
      merchantName,
      currency: 'MYR',
      items,
      subtotalSen,
      taxSen,
      serviceChargeSen,
      // Phase 9A (BUG-004): discountSen keeps ONLY what the model itself
      // classified as bill-level. Negative lines never auto-contribute —
      // their resolution is the leader's explicit action.
      discountSen,
      roundingAdjustmentSen,
      totalSen,
      warnings,
    },
    warnings,
  }
}

// ---------------------------------------------------------------------------
// Deterministic reconciliation (computed separately from extraction)
// ---------------------------------------------------------------------------

export function reconcile(draft: ReceiptDraft): ReconciliationResult {
  const warnings: string[] = []

  const knownParts = [draft.subtotalSen, draft.taxSen, draft.serviceChargeSen, draft.discountSen, draft.roundingAdjustmentSen]
  const allPartsKnown = knownParts.every((v) => v !== null)

  const PART_LABELS: Array<[string, unknown]> = [
    ['subtotal', draft.subtotalSen],
    ['tax', draft.taxSen],
    ['service charge', draft.serviceChargeSen],
    ['discount', draft.discountSen],
    ['rounding adjustment', draft.roundingAdjustmentSen],
  ]
  for (const [label, value] of PART_LABELS) {
    if (value === null) warnings.push(`The ${label} was not readable — please fill it in manually.`)
  }

  let calculatedTotalSen: number | null = null
  if (allPartsKnown) {
    const sum = draft.subtotalSen! + draft.taxSen! + draft.serviceChargeSen! - draft.discountSen! + draft.roundingAdjustmentSen!
    if (sum < 0) {
      // C09: negative totals are reported but NOT formatted or compared.
      warnings.push('The extracted charges produce a negative total — please review the receipt amounts.')
    } else {
      calculatedTotalSen = sum
      if (draft.totalSen !== null && calculatedTotalSen !== draft.totalSen) {
        warnings.push(
          `Printed total does not match the calculated total (calculated ${(calculatedTotalSen / 100).toFixed(2)}, printed ${(draft.totalSen / 100).toFixed(2)}). Please review.`,
        )
      }
    }
  }

  if (draft.subtotalSen !== null && draft.items.length > 0) {

  const itemsAllKnown = draft.items.every((i) => i.lineTotalSen !== null)
    if (itemsAllKnown) {
      const itemSum = draft.items.reduce((acc, i) => acc + (i.lineTotalSen ?? 0), 0)
      if (Number.isSafeInteger(itemSum)) {
        if (itemSum !== draft.subtotalSen) {
          warnings.push(
            `Item lines sum to ${(itemSum / 100).toFixed(2)} but the printed subtotal is ${(draft.subtotalSen / 100).toFixed(2)} — please review.`,
          )
        }
      } else {
        warnings.push('The item totals are too large to verify automatically — please review manually.')
      }
    }
  }

  if (draft.totalSen === null) {
    warnings.push('Receipt total was not readable — please fill it in manually.')
  }

  for (const item of draft.items) {
    const { quantity, unitPriceSen, lineTotalSen, name } = item
    if (quantity !== null && unitPriceSen !== null && lineTotalSen !== null) {
      const expected = quantity * unitPriceSen
      if (!Number.isSafeInteger(expected)) {
        warnings.push(`Item "${name}" has values too large to verify automatically — please review.`)
      } else if (expected !== lineTotalSen) {
        warnings.push(
          `Item "${name}" line total differs from quantity × unit price — possibly a line discount; please review.`,
        )
      }
    }
    if (quantity === null) {
      warnings.push(`Item "${name}" quantity was unreadable — please set it before claiming.`)
    }
    if (unitPriceSen === null) {
      warnings.push(`Item "${name}" unit price was unreadable — please fill it in manually.`)
    }
    if (lineTotalSen === null) {
      warnings.push(`Item "${name}" line total was unreadable — please fill it in manually.`)
    }
  }

  return { calculatedTotalSen, warnings }
}
