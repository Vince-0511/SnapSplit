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

/** Empty editable item (all values unknown). */
export function createEmptyItem(name = '') {
  return { id: newItemId(), name, quantity: null, unitPriceSen: null, lineTotalSen: null }
}

/** Empty manual-entry draft (Phase 4B manual-entry handoff). */
export function createEmptyDraft() {
  return {
    merchantName: '',
    currency: 'MYR',
    items: [createEmptyItem()],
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
    items: extractionDraft.items.map((item) => ({ ...item, id: newItemId() })),
  }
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
  if (item.quantity !== null && (item.quantity < 1 || item.quantity > MAX_QUANTITY)) {
    errors.quantity = `Quantity must be 1–${MAX_QUANTITY}.`
  }
  if (item.unitPriceSen !== null && (item.unitPriceSen < 0 || item.unitPriceSen > MAX_SEN)) {
    errors.unitPriceSen = 'Unit price is out of range.'
  }
  if (item.lineTotalSen !== null && (item.lineTotalSen < 0 || item.lineTotalSen > MAX_SEN)) {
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

  // Required names + per-item validation (at least one item with content).
  const meaningfulItems = draft.items.filter(
    (i) => i.name.trim() || i.quantity !== null || i.unitPriceSen !== null || i.lineTotalSen !== null,
  )
  if (meaningfulItems.length === 0) {
    warnings.push('Add at least one item before confirming.')
  }
  for (const item of draft.items) {
    const hasContent = item.name.trim() || item.quantity !== null ||
      item.unitPriceSen !== null || item.lineTotalSen !== null
    if (hasContent) {
      const errors = validateItem(item)
      if (Object.keys(errors).length > 0) itemErrors[item.id] = errors
      warnings.push(...itemLineWarnings(item))
    }
  }

  // Required financial values must be resolved (null = unresolved).
  const FIELD_LABELS = [
    ['subtotalSen', 'subtotal'],
    ['taxSen', 'tax'],
    ['serviceChargeSen', 'service charge'],
    ['discountSen', 'discount'],
    ['roundingAdjustmentSen', 'rounding adjustment'],
    ['totalSen', 'receipt total'],
  ]
  const missing = FIELD_LABELS.filter(([key]) => draft[key] === null).map(([, label]) => label)
  if (missing.length > 0) {
    warnings.push(`Unresolved: ${missing.join(', ')} — fill in every amount (use the "is 0" control for absent charges).`)
  }

  // Safe-arithmetic sanity on the parts.
  const partsInvalid = FIELD_LABELS.some(([key]) => {
    const v = draft[key]
    return v !== null && (!Number.isSafeInteger(v) || Math.abs(v) > MAX_SEN)
  })
  if (partsInvalid) warnings.push('One or more amounts are outside the supported range.')

  // A: Σ line totals vs printed subtotal (only when fully known).
  let subtotalDiffSen = null
  const itemsWithTotals = draft.items.filter((i) => i.lineTotalSen !== null)
  if (draft.subtotalSen !== null && itemsWithTotals.length === draft.items.length && draft.items.length > 0) {
    const itemSum = draft.items.reduce((acc, i) => acc + i.lineTotalSen, 0)
    if (!Number.isSafeInteger(itemSum)) {
      warnings.push('Item totals are too large to verify automatically.')
    } else {
      subtotalDiffSen = itemSum - draft.subtotalSen
      if (subtotalDiffSen !== 0) {
        warnings.push(
          `Item lines sum to ${(itemSum / 100).toFixed(2)} — differs from the printed subtotal ${(draft.subtotalSen / 100).toFixed(2)} by ${((subtotalDiffSen / 100).toFixed(2))}.`,
        )
      }
    }
  }

  // B: calculated total vs printed total (only when fully known).
  let calculatedTotalSen = null
  let totalDiffSen = null
  if (!missing.length && !partsInvalid) {
    calculatedTotalSen =
      draft.subtotalSen + draft.taxSen + draft.serviceChargeSen - draft.discountSen + draft.roundingAdjustmentSen
    if (calculatedTotalSen < 0) {
      warnings.push('The charges produce a negative total — check the discount and amounts.')
      calculatedTotalSen = null
    } else if (draft.totalSen !== null) {
      totalDiffSen = calculatedTotalSen - draft.totalSen
      if (totalDiffSen !== 0) {
        warnings.push(
          `Calculated total ${(calculatedTotalSen / 100).toFixed(2)} differs from the printed total ${(draft.totalSen / 100).toFixed(2)} by ${((totalDiffSen / 100).toFixed(2))}.`,
        )
      }
    }
  }

  // Non-negative final total is required once known.
  if (draft.totalSen !== null && draft.totalSen < 0) {
    warnings.push('The receipt total cannot be negative.')
  }

  // Status determination (§7).
  let status
  if (Object.keys(itemErrors).length > 0 || partsInvalid ||
      (draft.totalSen !== null && draft.totalSen < 0)) {
    status = 'INVALID'
  } else if (missing.length > 0 || meaningfulItems.length === 0) {
    status = 'INCOMPLETE'
  } else if (subtotalDiffSen !== null && subtotalDiffSen !== 0) {
    status = 'SUBTOTAL_MISMATCH'
  } else if (calculatedTotalSen === null) {
    // Negative calculated total (or unsafe parts): never confirmable.
    status = 'INVALID'
  } else if (totalDiffSen !== null && totalDiffSen !== 0) {
    status = 'TOTAL_MISMATCH'
  } else {
    status = 'READY'
  }

  return { status, itemErrors, warnings, subtotalDiffSen, totalDiffSen, calculatedTotalSen }
}

/**
 * Normalized Phase 4D publication payload. Returns { ok, payload, errors }.
 * Only a READY draft produces a payload; unknowns are not permitted.
 */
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
      subtotalSen: draft.subtotalSen,
      taxSen: draft.taxSen,
      serviceChargeSen: draft.serviceChargeSen,
      discountSen: draft.discountSen,
      roundingAdjustmentSen: draft.roundingAdjustmentSen,
      totalSen: draft.totalSen,
      items: draft.items.map((item) => ({
        name: item.name.trim(),
        quantity: item.quantity,
        unitPriceSen: item.unitPriceSen,
        lineTotalSen: item.lineTotalSen,
      })),
    },
  }
}
