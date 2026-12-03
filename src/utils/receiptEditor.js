/**
 * receiptEditor.js — pure draft mutation, validation and reconciliation for
 * the receipt editor (Phase 4C). Deterministic recalculation on every change;
 * integer-sen arithmetic only; no tolerance — mismatches are surfaced.
 */

import { MAX_SEN, MAX_QUANTITY } from './moneyInput'

/** Create a stable identifier for editor items (never array indexes). */
let itemSeq = 0
export function newItemId() {
  itemSeq += 1
  return `item-${itemSeq}-${Math.random().toString(36).slice(2, 8)}`
}

/** Empty editable item (all values unknown).
 *  `lineTotalAuto: true` (manual-entry items) → line total auto-calculates
 *  from quantity × unit price whenever both are valid; a manual line-total
 *  edit flips the flag to an explicit override. AI-drafted items never set
 *  this flag, so AI-extracted line totals are never overwritten automatically. */
export function createEmptyItem(name = '') {
  return {
    id: newItemId(), name, quantity: null, unitPriceSen: null,
    lineTotalSen: null, lineTotalAuto: true, unitPriceDerived: false,
  }
}

/** Empty manual-entry draft (Phase 4B manual-entry handoff). */
export function createEmptyDraft() {
  return {
    merchantName: '',
    currency: 'MYR',
    items: [createEmptyItem()],
    // Manual-entry drafts auto-calculate the subtotal from item line totals;
    // a manual subtotal edit flips this to an explicit override. AI drafts
    // never set it, preserving AI-extracted subtotals.
    subtotalAuto: true,
    // Phase 9B.3: percentage-based charge modes (manual-entry drafts only).
    // Mode: 'auto' (amount = rate × subtotal) or 'manual' (explicit override).
    // Rates are basis points for exact integer math (6% = 600 bp). AI drafts
    // use 'manual' mode — extracted amounts are the source of truth, and the
    // UI shows their effective percentages as inferred, not confirmed rates.
    taxRateMode: 'manual',
    taxRateBp: 0,
    serviceRateMode: 'manual',
    serviceRateBp: 0,
    subtotalSen: null,
    taxSen: null,
    serviceChargeSen: null,
    discountSen: null,
    roundingAdjustmentSen: null,
    totalSen: null,
    warnings: [],
  }
}

/** Convert an AI extraction draft into an editable draft (adds ids). */
export function toEditableDraft(extractionDraft) {
  return {
    ...extractionDraft,
    merchantName: extractionDraft.merchantName ?? '',
    // AI drafts preserve the extracted subtotal (undefined = manual mode —
    // the extracted amount is authoritative until the leader overrides it).
    // BUG-004: preserve structured unresolved adjustments through draft
    // conversion — they gate publication until the leader resolves them.
    unresolvedAdjustments: (extractionDraft.unresolvedAdjustments ?? []).map(
      (adj) => ({ ...adj }),
    ),
    items: extractionDraft.items.map((item) => ({
      ...item,
      id: newItemId(),
      // Extracted unit prices are never 'derived', and a folded item-level
      // discount is preserved so the confirmation flow can warn before any
      // restore-to-auto recalculates the net line total away.
      unitPriceDerived: false,
      // BUG-004/9A: items with an Edge-Function-folded item-level discount
      // have an authoritative NET line total — they start in override mode
      // (never auto-recalculated). Normal AI items get auto mode, matching
      // manual-entry items; the leader can still override via the chip.
      lineTotalAuto: item.itemLevelDiscountSen === undefined,
    })),
  }
}

/**
 * Compute an item's automatic line total from quantity × unit price.
 * Integer-sen arithmetic (both inputs are already integer sen / count).
 * Returns null when either input is missing or invalid — incomplete or
 * invalid inputs are UNKNOWN, never zero.
 */
export function autoLineTotal(item) {
  const { quantity, unitPriceSen } = item
  if (quantity === null || unitPriceSen === null) return null
  if (!Number.isInteger(quantity) || quantity < 1) return null
  if (!Number.isInteger(unitPriceSen) || unitPriceSen < 0) return null
  return quantity * unitPriceSen
}

/**
 * Derive a missing unit price from quantity and line total when the line
 * total divides evenly in integer sen (real receipts often omit the unit
 * price column). Returns the integer-sen unit price, or null when:
 *  - a unit price is already present (never overwrite extracted/manual values),
 *  - quantity or line total is missing/invalid, or
 *  - the line total is NOT exactly divisible by quantity (e.g. qty 3,
 *    RM 10.00 — no silent rounding; the user resolves it manually).
 */
export function deriveUnitPrice(item) {
  const { quantity, unitPriceSen, lineTotalSen } = item
  if (unitPriceSen !== null) return null // never overwrite an existing value
  if (quantity === null || !Number.isInteger(quantity) || quantity < 1) return null
  if (lineTotalSen === null || !Number.isInteger(lineTotalSen) || lineTotalSen < 0) return null
  if (lineTotalSen % quantity !== 0) return null
  return lineTotalSen / quantity
}

/**
 * Sum of all VALID item line totals. Returns null unless every meaningful
 * item contributes a valid line total — an incomplete item set never yields
 * a (possibly wrong) complete subtotal. Items that are entirely empty
 * (no name/qty/price/line) are ignored rather than blocking the sum.
 */
export function autoSubtotal(items) {
  if (!Array.isArray(items) || items.length === 0) return null
  let sum = 0
  for (const item of items) {
    const hasContent = Boolean(item.name?.trim()) ||
      item.quantity !== null || item.unitPriceSen !== null ||
      item.lineTotalSen !== null
    if (!hasContent) continue
    if (item.lineTotalSen === null || item.lineTotalSen < 0) return null
    sum += item.lineTotalSen
  }
  return sum
}

/**
 * Expected grand total: subtotal + tax + service charge − discount +
 * rounding adjustment. Returns null unless ALL components are known —
 * unknown components are never silently treated as zero.
 */
export function autoExpectedTotal(draft) {
  const { subtotalSen, taxSen, serviceChargeSen, discountSen, roundingAdjustmentSen } = draft
  if (subtotalSen === null || taxSen === null || serviceChargeSen === null ||
      discountSen === null || roundingAdjustmentSen === null) return null
  if ([subtotalSen, taxSen, serviceChargeSen, discountSen, roundingAdjustmentSen]
      .some((v) => !Number.isInteger(v))) return null
  return subtotalSen + taxSen + serviceChargeSen - discountSen + roundingAdjustmentSen
}

/**
 * Validate one item. Returns a map of field → error message (empty = valid).
 * Zero quantities/prices are invalid per the backend contract; null = unknown.
 */
export function validateItem(item) {
  const errors = {}
  if (!item.name || !item.name.trim()) {
    errors.name = 'Every item needs a name.'
  } else if (item.name.length > 80) {
    errors.name = 'Item names are limited to 80 characters.'
  }
  // C07: quantity must be a positive integer 1–MAX_QUANTITY when present.
  if (item.quantity !== null &&
      (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > MAX_QUANTITY)) {
    errors.quantity = `Quantity must be a whole number between 1 and ${MAX_QUANTITY}.`
  }
  // C07: monetary fields must be non-negative integers within limits.
  if (item.unitPriceSen !== null &&
      (!Number.isInteger(item.unitPriceSen) || item.unitPriceSen < 0 || item.unitPriceSen > MAX_SEN)) {
    errors.unitPriceSen = 'Unit price is out of range.'
  }
  if (item.lineTotalSen !== null &&
      (!Number.isInteger(item.lineTotalSen) || item.lineTotalSen < 0 || item.lineTotalSen > MAX_SEN)) {
    errors.lineTotalSen = 'Line total is out of range.'
  }
  return errors
}

/**
 * Per-item reconciliation: quantity × unit price vs the printed line total.
 * Only checked when all three are known. Discrepancy → warning (the schema
 * supports differing totals — line-level discounts are legitimate; the
 * warning ensures the leader deliberately confirms them).
 */
export function itemLineWarnings(item) {
  const warnings = []
  const { quantity, unitPriceSen, lineTotalSen, name } = item
  if (quantity !== null && unitPriceSen !== null && lineTotalSen !== null) {
    const expected = quantity * unitPriceSen
    if (!Number.isSafeInteger(expected)) {
      warnings.push(`"${name}" values are too large to verify automatically.`)
    } else if (expected !== lineTotalSen) {
      warnings.push(
        `"${name}": quantity × unit price is ${(expected / 100).toFixed(2)} but the line total is ${(lineTotalSen / 100).toFixed(2)} — confirm this is a line discount or correct the values.`,
      )
    }
  }
  return warnings
}

/**
 * Full draft validation + two independent reconciliations (§6):
 *   A. Σ line totals vs printed subtotal
 *   B. subtotal + tax + service − discount + rounding vs printed total
 * No tolerance; differences are reported in sen. Returns
 * { status, itemErrors, warnings, subtotalDiffSen, totalDiffSen, calculatedTotalSen }.
 */
export function validateDraft(draft) {
  const itemErrors = {}
  const warnings = []

  // B03: ONE meaningfulItems collection used for validation, subtotal
  // calculation and payload construction (empty placeholders excluded
  // consistently everywhere).
  const meaningfulItems = draft.items.filter(
    (i) => i.name.trim() || i.quantity !== null || i.unitPriceSen !== null || i.lineTotalSen !== null,
  )

  // B03: currency must be MYR (never relabelled).
  const currencyValid = draft.currency === 'MYR'

  // B03: merchant length parity with the server (≤80).
  const merchantValid = draft.merchantName.length <= 80

  // B03: item count parity with the server (1–100 after filtering).
  const itemCountValid = meaningfulItems.length >= 1 && meaningfulItems.length <= 100

  // Per-item validation: every meaningful item must be valid AND complete —
  // unknown (null) quantity/price/line blocks READY with field errors.
  for (const item of draft.items) {
    const hasContent = item.name.trim() || item.quantity !== null ||
      item.unitPriceSen !== null || item.lineTotalSen !== null
    if (!hasContent) continue
    const errors = validateItem(item)
    if (item.quantity === null) errors.quantity = 'Quantity is required.'
    if (item.unitPriceSen === null) errors.unitPriceSen = 'Unit price is required.'
    if (item.lineTotalSen === null) errors.lineTotalSen = 'Line total is required.'
    if (Object.keys(errors).length > 0) itemErrors[item.id] = errors
    warnings.push(...itemLineWarnings(item))
  }

  // B03: all six financial fields must be valid bounded integers; all except
  // rounding non-negative.
  const FIELD_LABELS = [
    ['subtotalSen', 'subtotal', false],
    ['taxSen', 'tax', false],
    ['serviceChargeSen', 'service charge', false],
    ['discountSen', 'discount', false],
    ['roundingAdjustmentSen', 'rounding adjustment', true],
    ['totalSen', 'receipt total', false],
  ]
  let missingAmounts = false
  let amountsValid = true
  FIELD_LABELS.forEach(([key, label, allowNegative]) => {
    const v = draft[key]
    if (v === null) {
      warnings.push(`Unresolved: ${label} — fill in every amount (use the "is 0" control for absent charges).`)
      missingAmounts = true
      amountsValid = false
    }
    if (v !== null && (!Number.isSafeInteger(v) || Math.abs(v) > MAX_SEN)) {
      warnings.push(`${label} is outside the supported range.`)
      amountsValid = false
    }
    if (v !== null && !allowNegative && v < 0) {
      warnings.push(`${label} cannot be negative.`)
      amountsValid = false
    }
  })
  const partsInvalid = !amountsValid && !missingAmounts // type/range problems

  // A: Σ line totals vs printed subtotal — computed only when every item has
  // a line total and the subtotal is known; never silently skipped to READY
  // (a missing subtotal is already INCOMPLETE above).
  let subtotalDiffSen = null
  if (draft.subtotalSen !== null && meaningfulItems.length > 0 &&
      meaningfulItems.every((i) => i.lineTotalSen !== null)) {
    // 6: same filtered items as validation/payload — placeholders excluded.
    const itemSum = meaningfulItems.reduce((acc, i) => acc + i.lineTotalSen, 0)
    if (Number.isSafeInteger(itemSum)) {
      subtotalDiffSen = itemSum - draft.subtotalSen
      if (subtotalDiffSen !== 0) {
        warnings.push(
          `Item lines sum to ${(itemSum / 100).toFixed(2)} — differs from the printed subtotal ${(draft.subtotalSen / 100).toFixed(2)} by ${(subtotalDiffSen / 100).toFixed(2)}.`,
        )
      }
    } else {
      warnings.push('Item totals are too large to verify automatically.')
    }
  }

  // B: calculated total vs printed total (exact, integer sen).
  let calculatedTotalSen = null
  let totalDiffSen = null
  if (amountsValid) {
    const sum = draft.subtotalSen + draft.taxSen + draft.serviceChargeSen -
      draft.discountSen + draft.roundingAdjustmentSen
    if (sum < 0) {
      warnings.push('The charges produce a negative total — check the discount and amounts.')
    } else {
      calculatedTotalSen = sum
      if (draft.totalSen !== null) {
        totalDiffSen = calculatedTotalSen - draft.totalSen
        if (totalDiffSen !== 0) {
          warnings.push(
            `Calculated total ${(calculatedTotalSen / 100).toFixed(2)} differs from the printed total ${(draft.totalSen / 100).toFixed(2)} by ${(totalDiffSen / 100).toFixed(2)}.`,
          )
        }
      }
    }
  }

  if (draft.totalSen !== null && draft.totalSen < 0) {
    warnings.push('The receipt total cannot be negative.')
  }

  // B03: explicit status determination. Checks ordered so that:
  //   1. structural/limit violations → INVALID
  //   2. unknown amounts/items → INCOMPLETE (resolvable, not malformed)
  //   3. reconciliation mismatches → SUBTOTAL_MISMATCH / TOTAL_MISMATCH
  //   4. everything holds → READY
  let status
  const hasUnknownAmounts = FIELD_LABELS.some(([key]) => draft[key] === null)
  // BUG-004: unresolved promotion adjustments always block READY — even when
  // the remaining amounts happen to reconcile. The leader must resolve each
  // one (associate, classify as bill-level discount, confirm included, or
  // leave as an explicit manual adjustment).
  const hasUnresolvedAdjustments = Array.isArray(draft.unresolvedAdjustments) &&
    draft.unresolvedAdjustments.some((a) => a && a.resolved === false)
  // BUG-004: unresolved adjustments take PRECEDENCE over all other statuses —
  // even when the remaining amounts happen to reconcile, publication is
  // blocked until the leader resolves each one.
  if (meaningfulItems.length === 0) {
    // Empty draft / all placeholders: resolvable by adding items.
    status = 'INCOMPLETE'
  } else if (hasUnresolvedAdjustments) {
    status = 'UNRESOLVED_ADJUSTMENTS'
  } else if (!currencyValid || !merchantValid || !itemCountValid || partsInvalid ||
      (meaningfulItems.length > 100) ||
      Object.keys(itemErrors).length > 0 ||
      meaningfulItems.some((i) =>
        i.quantity === null || i.unitPriceSen === null || i.lineTotalSen === null)) {
    status = 'INVALID'
  } else if (hasUnknownAmounts) {
    status = 'INCOMPLETE'
  } else if (draft.totalSen !== null && draft.totalSen < 0) {
    status = 'INVALID'
  } else if (subtotalDiffSen !== null && subtotalDiffSen !== 0) {
    status = 'SUBTOTAL_MISMATCH'
  } else if (calculatedTotalSen === null ||
      (draft.totalSen !== null && totalDiffSen !== null && totalDiffSen !== 0)) {
    status = 'TOTAL_MISMATCH'
  } else {
    status = 'READY'
  }

    return { status, itemErrors, warnings, subtotalDiffSen, totalDiffSen, calculatedTotalSen, unresolvedAdjustments: draft.unresolvedAdjustments ?? [] }
}

export function toPublicationPayload(draft) {
  const validation = validateDraft(draft)
  if (validation.status !== 'READY') {
    return { ok: false, errors: validation.warnings, status: validation.status }
  }
  return {
    ok: true,
    payload: {
      merchantName: draft.merchantName.trim() || null,
      currency: 'MYR',
      imagePath: draft.imagePath ?? null,
      subtotalSen: draft.subtotalSen,
      taxSen: draft.taxSen,
      serviceChargeSen: draft.serviceChargeSen,
      discountSen: draft.discountSen,
      roundingAdjustmentSen: draft.roundingAdjustmentSen,
      totalSen: draft.totalSen,
      // R06: empty placeholder items excluded consistently (same rule as
      // validateDraft's meaningfulItems); READY guarantees completeness.
      items: draft.items
        .filter((i) => i.name.trim() || i.quantity !== null ||
                i.unitPriceSen !== null || i.lineTotalSen !== null)
        .map((item) => ({
          name: item.name.trim(),
          quantity: item.quantity,
          unitPriceSen: item.unitPriceSen,
          lineTotalSen: item.lineTotalSen,
        })),
    },
  }
}
