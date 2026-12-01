/**
 * currency.js — helpers for working with money in integer sen.
 *
 * RULE: all money in SnapSplit is stored and calculated as integer sen
 * (RM 1.00 = 100 sen). Never use floating-point numbers for money math.
 * These helpers are only for displaying values and parsing user input.
 */

/**
 * Format an integer-sen amount as a Malaysian Ringgit string.
 * Examples: formatMYR(10340) → "RM 103.40", formatMYR(500) → "RM 5.00"
 */
export function formatMYR(sen) {
  if (!Number.isInteger(sen)) {
    throw new Error(`formatMYR expects integer sen, received: ${sen}`)
  }
  const isNegative = sen < 0
  const absolute = Math.abs(sen)
  const ringgit = Math.floor(absolute / 100)
  const senn = String(absolute % 100).padStart(2, '0')
  return `${isNegative ? '-' : ''}RM ${ringgit}.${senn}`
}

/**
 * Parse user text like "12.50" or "RM 12.50" into integer sen.
 * Returns null when the input is not a valid non-negative amount.
 * Examples: parseMYR("12.5") → 1250, parseMYR("abc") → null
 */
export function parseMYR(text) {
  if (typeof text !== 'string') return null
  const cleaned = text.replace(/^RM\s*/i, '').trim()
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null
  const [ringgitPart, sennPart = '0'] = cleaned.split('.')
  const senn = Number(sennPart.padEnd(2, '0'))
  return Number(ringgitPart) * 100 + senn
}
