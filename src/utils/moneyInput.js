/**
 * moneyInput.js — decimal-string ↔ integer-sen conversion for receipt
 * editing. All arithmetic happens in integer sen; RM inputs are parsed from
 * strings (never float math) with at most two decimal places allowed.
 */

export const MAX_SEN = 2_000_000_000 // matches the Edge Function/backend limit
export const MAX_QUANTITY = 1_000 // matches the Edge Function limit

/**
 * Parse a user-typed RM amount ("12.50", "12.5", "0.00") into integer sen.
 * Returns { ok: true, sen } or { ok: false, error }.
 * - Empty/whitespace → null sen (unknown).
 * - More than two decimal places, malformed numbers → error.
 * - Negative values → error UNLESS allowNegative (rounding adjustment only).
 * - Values above MAX_SEN → error.
 */
export function parseRMInput(text, { allowNegative = false } = {}) {
  const trimmed = (text ?? '').trim()
  if (trimmed === '') return { ok: true, sen: null } // unknown
  // A lone minus is an intermediate typing state — treat as not-yet-entered
  // rather than an error so users can type "-0.01" naturally.
  if (trimmed === '-') return { ok: true, sen: null }
  const sign = trimmed.startsWith('-') ? -1 : 1
  const unsigned = allowNegative ? trimmed.replace(/^-/, '') : trimmed
  if (!/^\d+(\.\d{0,2})?$/.test(unsigned)) {
    return {
      ok: false,
      error: allowNegative
        ? 'Use an amount with at most two decimals, e.g. 12.50 or -0.01.'
        : 'Use a RM amount with at most two decimals, e.g. 12.50.',
    }
  }
  const [ringgit, decimals = ''] = unsigned.split('.')
  const magnitude = Number(ringgit) * 100 + Number(decimals.padEnd(2, '0'))
  const sen = sign * magnitude
  if (!Number.isSafeInteger(sen)) {
    return { ok: false, error: 'This amount is too large.' }
  }
  if (Math.abs(sen) > MAX_SEN) {
    return { ok: false, error: `This amount exceeds the supported maximum (RM ${(MAX_SEN / 100).toLocaleString()}).` }
  }
  return { ok: true, sen }
}

/**
 * Format integer sen for an RM input field ("" when null/unknown).
 * Inverse of parseRMInput — never uses floating point.
 */
export function senToRMInput(sen, { allowNegative = false } = {}) {
  if (sen === null || sen === undefined) return ''
  if (!Number.isSafeInteger(sen) || Math.abs(sen) > MAX_SEN) return ''
  if (sen < 0 && !allowNegative) return ''
  const sign = sen < 0 ? '-' : ''
  const magnitude = Math.abs(sen)
  const ringgit = Math.floor(magnitude / 100)
  const decimals = String(magnitude % 100).padStart(2, '0')
  return `${sign}${ringgit}.${decimals}`
}

/**
 * Parse a quantity input. Positive integers only, 1..MAX_QUANTITY.
 * Empty → null (unknown).
 */
export function parseQuantityInput(text) {
  const trimmed = (text ?? '').trim()
  if (trimmed === '') return { ok: true, quantity: null }
  if (!/^\d+$/.test(trimmed)) {
    return { ok: false, error: 'Quantity must be a whole number.' }
  }
  const quantity = Number(trimmed)
  if (quantity < 1 || quantity > MAX_QUANTITY) {
    return { ok: false, error: `Quantity must be between 1 and ${MAX_QUANTITY}.` }
  }
  return { ok: true, quantity }
}
