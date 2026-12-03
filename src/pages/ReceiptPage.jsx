import { useEffect, useRef, useState } from 'react'
import {
  Camera, ScanLine, TriangleAlert, UploadCloud, X, RotateCcw, FileEdit,
} from 'lucide-react'
import Button from '../components/common/Button'
import Card from '../components/common/Card'
import LoadingSpinner from '../components/common/LoadingSpinner'
import ReceiptEditor from '../components/receipt/ReceiptEditor'
import PublishedReceiptView from '../components/receipt/PublishedReceiptView'
import { useReceiptDraft } from '../hooks/useReceiptDraft'
import { toPublicationPayload } from '../utils/receiptEditor'
import { useRoom } from '../hooks/useRoom'
import { extractReceipt } from '../services/aiService'
import {
  uploadReceiptImage, publishReceipt, getPublishedReceipt, getPublishedReceiptItems,
} from '../services/receiptService'
import { ROOM_STATUS, USE_MOCK_DATA } from '../utils/constants'
import {
  prepareReceiptImage, createPreviewUrl, revokePreviewUrl, RECEIPT_IMAGE_RULES,
} from '../utils/receiptImage'

/**
 * ReceiptPage — leader-only receipt preparation (Phase 4B).
 *
 * States: no image → selected/preview → validating → uploading → scanning →
 * extracted (with review warnings) → recoverable error.
 * Sequencing: validate locally → upload privately → extract via Edge
 * Function. A failed extraction does NOT require re-uploading — the stored
 * image is reused on retry.
 * Server-side authorization is the security boundary; UI checks are UX only.
 */

const SCANNING_STATES = ['validating', 'uploading', 'scanning']

/** Eligible room states for receipt preparation. */
const ELIGIBLE_STATES = new Set([ROOM_STATUS.WAITING, ROOM_STATUS.SELECTING])

function ReceiptPage() {
  const { room, isLeader, isMock, refresh } = useRoom()
  const [file, setFile] = useState(null)
  const [previewUrl, setPreviewUrl] = useState(null)
  const [phase, setPhase] = useState('idle') // idle|validating|uploading|scanning|extracted|error
  const [error, setError] = useState(null)
  const [convertedNotice, setConvertedNotice] = useState(false)
  const [uploadedPath, setUploadedPath] = useState(null) // retry without re-upload
  const [publishPhase, setPublishPhase] = useState('idle') // idle|publishing|published|error
  const publishPhaseRef = useRef('idle')
  useEffect(() => { publishPhaseRef.current = publishPhase }, [publishPhase])
  const [publishError, setPublishError] = useState(null)
  const [published, setPublished] = useState(null) // authoritative server receipt
  const opTokenRef = useRef(0) // R07: monotonic operation token
  const draftStore = useReceiptDraft(room?.id ?? null)
  const cameraInputRef = useRef(null)
  const galleryInputRef = useRef(null)
  const busy = SCANNING_STATES.includes(phase)

  // §8: revoke object URLs when replaced or on unmount.
  useEffect(() => () => revokePreviewUrl(previewUrl), [previewUrl])

  // C13: reset ALL publication state when the room identity changes — old
  // responses can never overwrite the new room's state.
  const pubRoomRef = useRef(room?.id ?? null)
  useEffect(() => {
    const currentRoomId = room?.id ?? null
    if (pubRoomRef.current !== currentRoomId) {
      pubRoomRef.current = currentRoomId
      pubSeq.current += 1 // invalidate in-flight publication responses
      opTokenRef.current += 1 // R07: invalidate ALL in-flight operations
      setPublished(null)
      setPublishPhase('idle')
      setPublishError(null)
    }
  }, [room?.id])

  // §8: warn when leaving with an unsaved draft.
  useEffect(() => {
    if (phase !== 'extracted' && phase !== 'editing') return undefined
    const handler = (event) => {
      event.preventDefault()
      event.returnValue = '' // legacy required for Chrome
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [phase])

  // §8: room-scoped draft isolation — switching rooms discards the draft.
  const roomKey = room?.id ?? 'none'
  const draftRoomRef = useRef(roomKey)
  useEffect(() => {
    if (draftRoomRef.current !== roomKey) {
      draftRoomRef.current = roomKey
      setUploadedPath(null)
      setPhase('idle')
      setFile(null)
      revokePreviewUrl(previewUrl)
      setPreviewUrl(null)
    }
  }, [roomKey]) // eslint-disable-line react-hooks/exhaustive-deps

  async function handleFileSelected(event) {
    const selected = event.target.files?.[0]
    // Reset the input so re-selecting the same file fires change again.
    event.target.value = ''
    setError(null)
    setUploadedPath(null)
    setConvertedNotice(false)

    setPhase('validating')
    const prepared = await prepareReceiptImage(selected)
    if (!prepared.ok) {
      setPhase('idle')
      setError(prepared.error)
      return
    }
    setFile(prepared.file)
    setConvertedNotice(prepared.needsConvert)
    revokePreviewUrl(previewUrl)
    setPreviewUrl(createPreviewUrl(prepared.file))
    setPhase('idle')
  }

  function removeImage() {
    setFile(null)
    revokePreviewUrl(previewUrl)
    setPreviewUrl(null)
    setError(null)
    setUploadedPath(null)
    setPhase('idle')
  }

  async function handleScan() {
    if (busy || !file) return
    setError(null)
    const scanToken = ++opTokenRef.current
    const roomId = currentRoomId
    try {
      // C11: upload (or reuse the already-uploaded image on retry) — the
      // returned canonical path is used IMMEDIATELY, not via async state.
      let pathForScan = uploadedPath
      if (!pathForScan) {
        setPhase('uploading')
        const { imagePath } = await uploadReceiptImage(roomId, file)
        pathForScan = imagePath
        setUploadedPath(imagePath)
      }
      // 4–6: AI extraction via the Edge Function.
      setPhase('scanning')
      const seq = draftStore.startScan()
      const response = await extractReceipt(file, roomId, pathForScan)
      // R07: stale guard — room change or newer op supersedes this scan.
      if (scanToken !== opTokenRef.current || (room?.id ?? null) !== roomId) return
      // C11/§8: stale-response protection — a newer interaction supersedes
      // this scan; the draft only accepts the current scan's image path.
      const accepted = draftStore.loadFromScan(
        { ...response.draft, imagePath: pathForScan },
        seq,
      )
      if (!accepted) return
      setPhase('editing')
    } catch (err) {
      setPhase('error')
      setError(err.message)
      // uploadedPath is kept: retrying reuses the stored image.
    }
  }

  // C08: authoritative published receipt with real bounded polling — every
  // 4 s while the tab is visible; overlapping requests prevented via an
  // in-flight flag; stale responses rejected via a monotonic sequence;
  // cleared on room change (C13).
  const pubSeq = useRef(0)
  const pubInFlight = useRef(false)
  useEffect(() => {
    if (USE_MOCK_DATA || !room?.id) return undefined
    let cancelled = false
    const roomId = room.id
    async function load() {
      if (pubInFlight.current) return
      // R07: any publication token advance supersedes polling.
      const pubToken = opTokenRef.current
      const seq = ++pubSeq.current
      pubInFlight.current = true
      try {
        const receipt = await getPublishedReceipt(roomId)
        // R07: stale — room changed, newer op, or a publication just succeeded
        if (cancelled || seq !== pubSeq.current || pubToken !== opTokenRef.current) return
        if (receipt) {
          const items = await getPublishedReceiptItems(receipt.receiptId)
          if (cancelled || seq !== pubSeq.current) return
          setPublished({ ...receipt, items })
          setPublishPhase('published')
        } else if (publishPhaseRef.current !== 'published') {
          setPublished(null)
        }
      } catch (err) {
        if (!cancelled && seq === pubSeq.current) setPublishError(err.message)
      } finally {
        pubInFlight.current = false
      }
    }
    load() // initial fetch — waiting→published transition without refresh
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') load()
    }, 4000)
    return () => {
      cancelled = true
      clearInterval(interval)
    }
  }, [room?.id])

  /** C10: synchronous in-flight guard against rapid duplicate submissions. */
  const publishingRef = useRef(false)
  /** R07: monotonically increasing operation token for stale-result rejection. */
  const currentRoomId = room?.id ?? null

  /**
   * R04/B05: canonical content comparison (ignores DB-generated ids).
   * Items are compared as a MULTISET — repeated identical lines count with
   * multiplicity; ordering is irrelevant. null and undefined are unified so
   * RPC readbacks and DB-normalized models compare identically.
   */
  function itemMultiset(items) {
    return items
      .map((i) => JSON.stringify({
        name: i?.name ?? null,
        quantity: i?.quantity ?? null,
        unitPriceSen: i?.unitPriceSen ?? null,
        lineTotalSen: i?.lineTotalSen ?? null,
      }))
      .sort()
      .join('|')
  }
  function receiptsMatchContent(a, b) {
    if (!a || !b) return false
    if ((a.merchantName ?? null) !== (b.merchantName ?? null)) return false
    if (a.currency !== b.currency) return false
    if ((a.imagePath ?? null) !== (b.imagePath ?? null)) return false
    const amounts = ['subtotalSen', 'taxSen', 'serviceChargeSen', 'discountSen',
      'roundingAdjustmentSen', 'totalSen']
    if (!amounts.every((k) => (a[k] ?? null) === (b[k] ?? null))) return false
    const itemsA = Array.isArray(a.items) ? a.items : []
    const itemsB = Array.isArray(b.items) ? b.items : []
    if (itemsA.length !== itemsB.length) return false
    return itemMultiset(itemsA) === itemMultiset(itemsB)
  }

  /**
   * §5/R04: publication with canonical-comparison recovery.
   *  - Success → authoritative view, draft cleared.
   *  - Uncertain outcome → authoritative readback:
   *      · matching content → confirm success, clear the draft;
   *      · different receipt → explicit conflict, draft preserved;
   *      · no persisted receipt → draft preserved for retry.
   */
  async function handlePublish() {
    // 5: synchronous duplicate guard BEFORE incrementing the token.
    if (publishingRef.current || publishPhase === 'publishing' || !draftStore.confirmed) return
    const token = ++opTokenRef.current
    const roomId = room?.id ?? null // live ref read, not a captured render var
    if (roomId === null) return
    publishingRef.current = true
    setPublishError(null)
    setPublishPhase('publishing')
    /** 5: stale-guard — token unchanged AND still the same live room. */
    const isCurrent = () => token === opTokenRef.current && (room?.id ?? null) === roomId
    try {
      const payload = toPublicationPayload(draftStore.draft)
      if (!payload.ok) {
        setPublishPhase('idle')
        if (isCurrent()) setPublishError(payload.errors.join(' '))
        return
      }
      try {
        const persisted = await publishReceipt(roomId, payload.payload)
        if (!isCurrent()) return // R07: stale — room changed or newer op
        setPublished(persisted)
        setPublishPhase('published')
        draftStore.clearDraft()
        setFile(null)
        revokePreviewUrl(previewUrl)
        setPreviewUrl(null)
        refresh()
        return
      } catch (publishErrorUnknown) {
        // R04: uncertain outcome — authoritative readback.
        const serverReceipt = await getPublishedReceipt(roomId)
        if (!isCurrent()) return // R07: stale
        if (serverReceipt) {
          const items = await getPublishedReceiptItems(serverReceipt.receiptId)
          if (!isCurrent()) return
          const serverModel = { ...serverReceipt, items }
          if (receiptsMatchContent(payload.payload, serverModel)) {
            // Matching publication confirmed → clear the draft.
            setPublished(serverModel)
            setPublishPhase('published')
            draftStore.clearDraft()
            refresh()
          } else {
            // R04: conflicting receipt — do NOT claim this draft published.
            setPublished(serverModel)
            setPublishPhase('published')
            setPublishError(
              'A different receipt is already published for this room. Your unsaved draft was preserved.',
            )
          }
          return
        }
        // No persisted receipt → draft preserved for retry.
        if (isCurrent()) {
          setPublishPhase('idle')
          setPublishError(publishErrorUnknown.message)
        }
      }
    } catch (err) {
      if (isCurrent()) {
        setPublishPhase('idle')
        setPublishError(err.message)
      }
    } finally {
      publishingRef.current = false
    }
  }

  function startManualEntry() {
    // §5/C11: manual mode builds a complete receipt without an image or
    // Gemini — it never inherits a previously scanned image path.
    setError(null)
    setUploadedPath(null)
    draftStore.startManualEntry()
    setPhase('editing')
  }

  // ---- Access control states ----------------------------------------------
  if (!isLeader) {
    // §8: members see the published receipt once available; a friendly
    // waiting state before that. No leader controls are ever rendered.
    if (published) {
      return <PublishedReceiptView receipt={published} isLeader={false} />
    }
    return (
      <Card>
        <h2 className="font-semibold">Receipt</h2>
        {publishError && (
          <p role="alert" className="mt-1 text-sm text-error">{publishError}</p>
        )}
        <p className="mt-1 text-sm text-ink-secondary">
          Only the leader uploads the receipt here. You&apos;ll claim your items
          in the Split tab once it&apos;s published.
        </p>
      </Card>
    )
  }

  if (isLeader && published) {
    // §7: one active published receipt per room — show it read-only. A
    // publication conflict warning (B05) remains visible above it.
    return (
      <div className="flex flex-col gap-4">
        {publishError && (
          <Card className="border border-warning/30 bg-amber-50">
            <p role="alert" className="text-sm text-warning">{publishError}</p>
          </Card>
        )}
        <PublishedReceiptView receipt={published} isLeader />
      </div>
    )
  }

  if (room && !ELIGIBLE_STATES.has(room.status)) {
    return (
      <Card>
        <h2 className="font-semibold">Receipt</h2>
        <p className="mt-1 text-sm text-ink-secondary">
          This room&apos;s bill is already locked — receipt changes are no longer possible.
        </p>
      </Card>
    )
  }

  // ---- Live-mode idle/selected/scanning UI ---------------------------------
  return (
      <div className="flex flex-col gap-4">
        {isMock && (
          <Card className="border border-warning/30 bg-amber-50">
            <p className="text-sm text-warning">
              Mock mode — scanning runs on sample data and nothing is uploaded.
            </p>
          </Card>
        )}

        {busy && <LoadingSpinner label={
          phase === 'validating' ? 'Validating image…'
          : phase === 'uploading' ? 'Uploading receipt privately…'
          : 'Scanning with AI… (usually a few seconds)'
        } />}

        {error && (
          <Card className="border border-error/30 bg-red-50">
            <p role="alert" className="flex items-start gap-1.5 text-sm text-error">
              <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              {error}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {file && (
                <Button variant="secondary" onClick={handleScan}>
                  <RotateCcw aria-hidden="true" className="size-4" />
                  {uploadedPath ? 'Retry scan (no re-upload)' : 'Retry'}
                </Button>
              )}
              <Button variant="ghost" onClick={removeImage}>Choose a different photo</Button>
            </div>
          </Card>
        )}

        {phase !== 'extracted' && (
          <>
            <Card>
              <h2 className="font-semibold">Upload receipt</h2>
              <p className="mt-1 text-sm text-ink-secondary">{RECEIPT_IMAGE_RULES}</p>

              {!previewUrl && !busy && (
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => cameraInputRef.current?.click()}
                    className="flex min-h-24 flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-line px-4 py-5 text-sm font-medium text-ink hover:border-primary hover:bg-primary-soft/40"
                  >
                    <Camera aria-hidden="true" className="size-6 text-primary" />
                    Take a photo
                  </button>
                  <button
                    type="button"
                    onClick={() => galleryInputRef.current?.click()}
                    className="flex min-h-24 flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-line px-4 py-5 text-sm font-medium text-ink hover:border-primary hover:bg-primary-soft/40"
                  >
                    <UploadCloud aria-hidden="true" className="size-6 text-primary" />
                    Choose from gallery
                  </button>
                </div>
              )}
              {/* Mobile camera capture + gallery/desktop picker */}
              <input ref={cameraInputRef} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
                capture="environment" className="sr-only" onChange={handleFileSelected}
                disabled={busy} aria-label="Take a photo of the receipt" />
              <input ref={galleryInputRef} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
                className="sr-only" onChange={handleFileSelected} disabled={busy}
                aria-label="Choose a receipt image" />

              {previewUrl && !busy && (
                <div className="mt-3">
                  <img src={previewUrl} alt="Receipt preview"
                    className="max-h-96 w-full rounded-xl border border-line object-contain" />
                  {convertedNotice && (
                    <p className="mt-2 flex items-center gap-1.5 text-sm text-info text-primary-dark bg-primary-soft rounded-lg px-3 py-2">
                      HEIC photo converted to JPEG for scanning.
                    </p>
                  )}
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button onClick={handleScan} disabled={busy}>
                      <ScanLine aria-hidden="true" className="size-4" />
                      Scan with AI
                    </Button>
                    <Button variant="secondary" onClick={() => cameraInputRef.current?.click()} disabled={busy}>
                      <RotateCcw aria-hidden="true" className="size-4" /> Replace
                    </Button>
                    <Button variant="ghost" onClick={removeImage} disabled={busy}>
                      <X aria-hidden="true" className="size-4" /> Remove
                    </Button>
                  </div>
                </div>
              )}
            </Card>

            <Card>
              <h2 className="font-semibold">Or enter the bill manually</h2>
              <p className="mt-1 text-sm text-ink-secondary">
                Prefer typing the items yourself? Create an empty draft.
              </p>
              <Button variant="secondary" className="mt-3" onClick={startManualEntry} disabled={busy}>
                <FileEdit aria-hidden="true" className="size-4" /> Start manual entry
              </Button>
            </Card>
          </>
        )}

        {publishError && (
          <Card className="border border-error/30 bg-red-50">
            <p role="alert" className="text-sm text-error">{publishError}</p>
            <p className="mt-1 text-xs text-ink-secondary">
              Your draft is preserved — you can retry publishing after fixing the problem.
            </p>
          </Card>
        )}
        {publishPhase === 'publishing' && (
          <LoadingSpinner label="Publishing the receipt to the room…" />
        )}
        {phase === 'editing' && draftStore.draft && (
          <>
            <ReceiptEditor
              draft={draftStore.draft}
              validation={draftStore.validation}
              confirmed={draftStore.confirmed}
              previewUrl={previewUrl}
              onMerchant={draftStore.updateMerchant}
              onAmount={draftStore.updateFinancialField}
              onRate={draftStore.setRateCharge}
              onRestoreRateAuto={draftStore.restoreRateChargeAuto}
              onResolveAdjustment={draftStore.resolveAdjustment}
              onRestoreSubtotalAuto={draftStore.restoreSubtotalAuto}
              onAddItem={draftStore.addItem}
              onRemoveItem={draftStore.removeItem}
              onItem={draftStore.updateItem}
              onConfirm={() => draftStore.confirm()}
              onPublish={handlePublish}
              publishing={publishPhase === 'publishing'}
            />
            <div className="flex flex-wrap gap-2">
              <Button variant="ghost" onClick={refresh}>Refresh room</Button>
            </div>
          </>
        )}
      </div>
  )
}

export default ReceiptPage
