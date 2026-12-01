/**
 * receiptResponse.js — validation of the scan-receipt Edge Function's
 * success response (Phase 4A, B04). Pure logic, unit-testable.
 *
 * Contract: { draft, calculatedTotalSen }
 *   draft: { merchantName, currency: 'MYR', items[], subtotalSen, taxSen,
 *            serviceChargeSen, discountSen, roundingAdjustmentSen,
 *            totalSen, warnings[] } — monetary values are integer sen or null
 *   calculatedTotalSen: null or a non-negative safe integer (REQUIRED)
 */

/** Nullable non-negative safe-integer sen check. */
function isValidSen(value, { allowNegative = false } = {}) {
  if (value === null) return true
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    (allowNegative || value >= 0) &&
    Math.abs(value) <= Number.MAX_SAFE_INTEGER
  )
}

function isValidItem(item) {
  if (typeof item !== 'object' || item === null) return false
  if (typeof item.name !== 'string' || item.name.trim().length === 0 || item.name.length > 80) {
    return false
  }
  return (
    isValidSen(item.quantity) &&
    item.quantity === null || (Number.isInteger(item.quantity) && item.quantity > 0)
  ) && isValidSen(item.unitPriceSen) && isValidSen(item.lineTotalSen)
}

/**
 * Validate a successful scan-receipt response.
 * Returns { ok: true, value } or { ok: false, error }.
 */
export function validateScanResponse(body) {
  if (typeof body !== 'object' || body === null) {
    return { ok: false, error: 'The receipt scanner returned an unexpected result. Please try again.' }
  }
  const { draft, calculatedTotalSen } = body

  // B04 (corrected): calculatedTotalSen is required and validated directly —
  // null OR a non-negative safe integer.
  if (!('calculatedTotalSen' in body) || !isValidSen(calculatedTotalSen)) {
    return { ok: false, error: 'The receipt scanner returned an unexpected result. Please try again.' }
  }

  if (typeof draft !== 'object' || draft === null) {
    return { ok: false, error: 'The receipt scanner returned an unexpected result. Please try again.' }
  }
  if (draft.currency !== 'MYR') {
    return { ok: false, error: 'The receipt scanner returned an unexpected result. Please try again.' }
  }
  if (!Array.isArray(draft.warnings) || draft.warnings.some((w) => typeof w !== 'string')) {
    return { ok: false, error: 'The receipt scanner returned an unexpected result. Please try again.' }
  }
  if (!Array.isArray(draft.items)) {
    return { ok: false, error: 'The receipt scanner returned an unexpected result. Please try again.' }
  }
  if (!draft.items.every(isValidItem)) {
    return { ok: false, error: 'The receipt scanner returned an unexpected result. Please try again.' }
  }
  if (
    !isValidSen(draft.subtotalSen) || !isValidSen(draft.taxSen) ||
    !isValidSen(draft.serviceChargeSen) || !isValidSen(draft.discountSen) ||
    !isValidSen(draft.roundingAdjustmentSen, { allowNegative: true }) ||
    !isValidSen(draft.totalSen)
  ) {
    return { ok: false, error: 'The receipt scanner returned an unexpected result. Please try again.' }
  }
  if (draft.merchantName !== null && (typeof draft.merchantName !== 'string' || draft.merchantName.length > 80)) {
    return { ok: false, error: 'The receipt scanner returned an unexpected result. Please try again.' }
  }
  return { ok: true, value: body }
}
