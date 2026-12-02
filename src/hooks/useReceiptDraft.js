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
  autoLineTotal, autoSubtotal,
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

  /** Load an AI extraction. Stale responses are dropped via the sequence. */
  const loadFromScan = useCallback((extractionDraft, seq) => {
    if (seq !== scanSeq.current) return false // stale response — discard
    setDraft(toEditableDraft(extractionDraft))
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
          const next = { ...i, ...patch }
          // Determine auto mode AFTER applying the patch:
          // explicit intent wins; otherwise inherit the item's flag.
          const isAuto = 'lineTotalAuto' in patch
            ? patch.lineTotalAuto === true
            : next.lineTotalAuto === true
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
        // Auto subtotal follows line totals when in auto mode.
        const subtotalSen = d.subtotalAuto ? autoSubtotal(items) : d.subtotalSen
        return { ...d, items, subtotalSen }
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
    addItem, removeItem, updateItem,
    confirm, clearDraft,
  }
}
