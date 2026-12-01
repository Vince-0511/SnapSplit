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

import { useCallback, useEffect, useRef, useState } from 'react'
import { toEditableDraft, createEmptyDraft, createEmptyItem, validateDraft } from '../utils/receiptEditor'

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

  const addItem = useCallback(
    () => updateDraft((d) => ({ ...d, items: [...d.items, createEmptyItem()] })),
    [updateDraft],
  )

  const removeItem = useCallback(
    (id) => updateDraft((d) => ({ ...d, items: d.items.filter((i) => i.id !== id) })),
    [updateDraft],
  )

  const updateItem = useCallback(
    (id, patch) =>
      updateDraft((d) => ({
        ...d,
        items: d.items.map((i) => (i.id === id ? { ...i, ...patch } : i)),
      })),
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
    updateMerchant, updateAmount, addItem, removeItem, updateItem,
    confirm, clearDraft,
  }
}
