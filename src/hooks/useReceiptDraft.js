/**
 * useReceiptDraft — room-scoped in-memory draft state for the receipt
 * editor (Phase 4C §8).
 *
 * Guarantees:
 *  - Draft never persists to localStorage (privacy contract).
 *  - Draft is discarded when the room changes (no cross-room mixing).
 *  - Stale async scan responses are ignored via a monotonic sequence —
 *    an edit after a scan always wins over a late-arriving extraction.
 *  - Any edit invalidates leader confirmation.
 */

import { useCallback, useRef, useState } from 'react'
import {
  toEditableDraft, createEmptyDraft, createEmptyItem, validateDraft,
  autoLineTotal, autoSubtotal, deriveUnitPrice,
} from '../utils/receiptEditor'

export function useReceiptDraft(roomId) {
  const [draft, setDraft] = useState(null)
  const [confirmed, setConfirmed] = useState(false)
  const scanSeq = useRef(0) // monotonic scan-response sequence (sync reads)
  const [draftRoomId, setDraftRoomId] = useState(roomId)

  // §8: cross-room isolation — reset the whole draft when the room changes.
  // Render-time state adjustment (React-recommended) + scan-sequence bump via
  // the same pending-increment mechanism the callbacks use.
  if (draftRoomId !== roomId) {
    setDraftRoomId(roomId)
    setDraft(null)
    setConfirmed(false)
  }

  /** Load an AI extraction. Stale responses are dropped via the sequence.
   *  Phase 9A.5: items with a missing unit price but divisible quantity/line
   *  total get a derived unit price (marked unitPriceDerived) at load time. */
  const loadFromScan = useCallback((extractionDraft, seq) => {
    if (seq !== scanSeq.current) return false // stale response — discard
    const editable = toEditableDraft(extractionDraft)
    setDraft({
      ...editable,
      items: editable.items.map((item) => {
        const derived = deriveUnitPrice(item)
        return derived !== null
          ? { ...item, unitPriceSen: derived, unitPriceDerived: true }
          : item
      }),
    })
    setConfirmed(false)
    return true
  }, [scanSeq])

  /** Begin a scan: returns the sequence to hand back with the response.
   *  Ref-based so the returned value is always current (no stale closures). */
  const startScan = useCallback(() => {
    scanSeq.current += 1
    return scanSeq.current
  }, [])

  /** Manual entry: empty draft, no scan response involved. */
  const startManualEntry = useCallback(() => {
    scanSeq.current += 1
    setDraft(createEmptyDraft())
    setConfirmed(false)
  }, [])

  /** Any edit invalidates confirmation (§7). */
  const updateDraft = useCallback((updater) => {
    setConfirmed(false)
    setDraft(updater)
  }, [])

  /** Phase 9B.3: recompute auto-mode charges from the current subtotal
   *  (integer sen; floor). */
  const recomputeAutoCharges = (d) => {
    const subtotal = d.subtotalAuto
      ? (autoSubtotal(d.items) ?? 0)
      : (d.subtotalSen ?? 0)
    return {
      ...(d.taxRateMode === 'auto'
        ? { taxSen: Math.round((subtotal * (d.taxRateBp ?? 0)) / 10000) } : {}),
      ...(d.serviceRateMode === 'auto'
        ? { serviceChargeSen: Math.round((subtotal * (d.serviceRateBp ?? 0)) / 10000) } : {}),
    }
  }

  const updateMerchant = useCallback(
    (merchantName) => updateDraft((d) => ({ ...d, merchantName })),
    [updateDraft],
  )

  const updateAmount = useCallback(
    (key, sen) => updateDraft((d) => ({ ...d, [key]: sen })),
    [updateDraft],
  )

  /**
   * Phase 9A: financial-field update with auto-calculation awareness.
   *  - Manual edit of `subtotalSen` switches the draft to an explicit
   *    subtotal override (subtotalAuto = false) — AI drafts are unaffected.
   *  - The printed total is never auto-filled here (explicit
   *    "Use calculated total" action only).
   */
  const updateFinancialField = useCallback(
    (key, sen) => updateDraft((d) => {
      if (key === 'subtotalSen' && d.subtotalAuto) {
        return { ...d, [key]: sen, subtotalAuto: false }
      }
      if (key === 'subtotalSen') {
        // Manual subtotal edit updates auto-mode charges from the new amount.
        const nextDraft = { ...d, [key]: sen }
        return { ...nextDraft, ...recomputeAutoCharges(nextDraft) }
      }
      return { ...d, [key]: sen }
    }),
    [updateDraft],
  )

  /** Restore automatic subtotal calculation (clears the override). */
  const restoreSubtotalAuto = useCallback(
    () => updateDraft((d) => {
      const sum = autoSubtotal(d.items)
      return { ...d, subtotalAuto: true, subtotalSen: sum }
    }),
    [updateDraft],
  )

  // Phase 9B.3: rate-based charge helpers. `setRateCharge` computes the
  // amount from the CURRENT subtotal in integer sen: amount = subtotal × bp
  // / 10000 (bp = basis points; 6% = 600 → ×600/10000). Only meaningful for
  // manual-entry drafts (AI drafts keep extracted amounts).
  const setRateCharge = useCallback(
    (kind, bp) => updateDraft((d) => {
      const subtotal = d.subtotalAuto
        ? (autoSubtotal(d.items) ?? 0)
        : (d.subtotalSen ?? 0)
      const amountKey = kind === 'tax' ? 'taxSen' : 'serviceChargeSen'
      return {
        ...d,
        [kind === 'tax' ? 'taxRateBp' : 'serviceRateBp']: bp,
        [kind === 'tax' ? 'taxRateMode' : 'serviceRateMode']: 'auto',
        [amountKey]: Math.round((subtotal * bp) / 10000),
      }
    }),
    [updateDraft],
  )

  const restoreRateChargeAuto = useCallback(
    (kind) => updateDraft((d) => {
      const bp = kind === 'tax' ? d.taxRateBp : d.serviceRateBp
      const subtotal = d.subtotalAuto
        ? (autoSubtotal(d.items) ?? 0)
        : (d.subtotalSen ?? 0)
      const amountKey = kind === 'tax' ? 'taxSen' : 'serviceChargeSen'
      return {
        ...d,
        [kind === 'tax' ? 'taxRateMode' : 'serviceRateMode']: 'auto',
        [amountKey]: Math.round((subtotal * bp) / 10000),
      }
    }),
    [updateDraft],
  )

  /** Editing a charge amount manually switches that charge to manual mode. */
  const setManualCharge = useCallback(
    (kind, sen) => updateDraft((d) => ({
      ...d,
      [kind === 'tax' ? 'taxRateMode' : 'serviceRateMode']: 'manual',
      [kind === 'tax' ? 'taxSen' : 'serviceChargeSen']: sen,
    })),
    [updateDraft],
  )

  const addItem = useCallback(
    () => updateDraft((d) => ({ ...d, items: [...d.items, createEmptyItem()] })),
    [updateDraft],
  )

  const removeItem = useCallback(
    (id) => updateDraft((d) => {
      const items = d.items.filter((i) => i.id !== id)
      const subtotalSen = d.subtotalAuto ? autoSubtotal(items) : d.subtotalSen
      return { ...d, items, subtotalSen }
    }),
    [updateDraft],
  )

  /**
   * Phase 9A: item update with auto-calculation. Patches carry an optional
   * `lineTotalAuto` intent:
   *  - qty/unit change on an auto item → line total recalculates (null when
   *    either input is incomplete/invalid — never zero).
   *  - manual line edit → { lineTotalAuto: false } = explicit override.
   *  - "auto" restore → { lineTotalAuto: true } = recalculate now.
   *  - Items without the flag (AI drafts) keep their extracted line totals.
   */
  const updateItem = useCallback(
    (id, patch) =>
      updateDraft((d) => {
        const items = d.items.map((i) => {
          if (i.id !== id) return i
          let next = { ...i, ...patch }
          // Determine auto mode AFTER applying the patch:
          // explicit intent wins; otherwise inherit the item's flag.
          const isAuto = 'lineTotalAuto' in patch
            ? patch.lineTotalAuto === true
            : next.lineTotalAuto === true

          // Phase 9A.5: derive a missing unit price from quantity + line total
          // (exact division only). Loop safety: derivation never overwrites an
          // existing unit price; in auto mode the line is always qty × unit,
          // so a re-derived unit is the fixed point of the recalculation; in
          // override mode the line is authoritative and no recalculation
          // follows. Never runs when the patch carries an explicit unit price
          // (manual entry or an extracted value).
          // Phase 9A.5: unit-price derivation and staleness rules.
          //  - A quantity-only change PRESERVES the unit price (derived or
          //    manual): the line recalculates from qty × unit below.
          //  - A line change re-derives a DERIVED unit from the new line, or
          //    clears the unit when the new line doesn't divide (never rounds).
          //    A manual unit is never touched.
          //  - A patch carrying an explicit unit price (typed) clears the
          //    derived marker.
          // Phase 9A.5: unit-price derivation and staleness.
          //  - Missing unit + divisible qty/line → derive (AI load, manual
          //    line entry, qty change with no unit).
          //  - An EXISTING unit (derived or manual) is never overwritten by
          //    derivation. When the LINE changes, only a DERIVED unit is
          //    refreshed (it was computed from the old line); a derived unit
          //    that can no longer be re-derived (non-divisible) is cleared
          //    for manual resolution. Manual units are never touched.
          //  - A patch carrying an explicit typed unit clears the marker.
          const lineChanged = 'lineTotalSen' in patch
          if (!('unitPriceSen' in patch)) {
            if (next.unitPriceSen === null) {
              const derived = deriveUnitPrice(next)
              if (derived !== null) {
                next = { ...next, unitPriceSen: derived, unitPriceDerived: true }
              }
            } else if (lineChanged && next.unitPriceDerived === true) {
              // A derived unit is stale when its inputs moved: re-derive from
              // the new line, or clear when no exact division exists. An
              // unchanged derivation is the fixed point (kept as-is).
              const derived = deriveUnitPrice({ ...next, unitPriceSen: null })
              if (derived !== null) {
                next = { ...next, unitPriceSen: derived }
              } else {
                next = { ...next, unitPriceSen: null, unitPriceDerived: false }
              }
            }
          } else if (patch.unitPriceSen !== null) {
            next = { ...next, unitPriceDerived: false }
          }

          if (!isAuto) return next
          const qtyOrUnitChanged = 'quantity' in patch || 'unitPriceSen' in patch
          if (qtyOrUnitChanged) {
            // Recalculate from quantity × unit price (null when incomplete).
            return { ...next, lineTotalSen: autoLineTotal(next) }
          }
          if ('lineTotalAuto' in patch) {
            // Restore-to-auto: recalculate immediately.
            return { ...next, lineTotalSen: autoLineTotal(next) }
          }
          return next
        })
        // Auto subtotal follows line totals when in auto mode; auto-mode
        // charges follow the subtotal (Phase 9B.3).
        const subtotalSen = d.subtotalAuto ? autoSubtotal(items) : d.subtotalSen
        const nextDraft = { ...d, items, subtotalSen }
        return { ...nextDraft, ...recomputeAutoCharges(nextDraft) }
      }),
    [updateDraft],
  )

  const confirm = useCallback(() => setConfirmed(true), [])

  const clearDraft = useCallback(() => {
    setDraft(null)
    setConfirmed(false)
    scanSeq.current += 1
  }, [])

  const validation = draft ? validateDraft(draft) : null

  return {
    draft, validation, confirmed,
    loadFromScan, startScan, startManualEntry,
    updateMerchant, updateAmount, updateFinancialField, restoreSubtotalAuto,
    setRateCharge, restoreRateChargeAuto, setManualCharge,
    addItem, removeItem, updateItem,
    confirm, clearDraft,
  }
}
