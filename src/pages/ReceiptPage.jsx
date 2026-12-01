import { useEffect, useRef, useState } from 'react'
import {
  Camera, ScanLine, TriangleAlert, UploadCloud, X, RotateCcw, FileEdit,
} from 'lucide-react'
import Button from '../components/common/Button'
import Card from '../components/common/Card'
import LoadingSpinner from '../components/common/LoadingSpinner'
import ReceiptEditor from '../components/receipt/ReceiptEditor'
import { useReceiptDraft } from '../hooks/useReceiptDraft'
import { useRoom } from '../hooks/useRoom'
import { extractReceipt } from '../services/aiService'
import { uploadReceiptImage } from '../services/receiptService'
import { ROOM_STATUS } from '../utils/constants'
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
  const [result, setResult] = useState(null) // final scan response (preview data)
  const draftStore = useReceiptDraft(room?.id ?? null)
  const cameraInputRef = useRef(null)
  const galleryInputRef = useRef(null)
  const busy = SCANNING_STATES.includes(phase)

  // §8: revoke object URLs when replaced or on unmount.
  useEffect(() => () => revokePreviewUrl(previewUrl), [previewUrl])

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
      setResult(null)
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
    setResult(null)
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
    setResult(null)
    setUploadedPath(null)
    setPhase('idle')
  }

  async function handleScan() {
    if (busy || !file) return
    setError(null)
    try {
      // 1–3: upload (or reuse the already-uploaded image on retry).
      if (!uploadedPath) {
        setPhase('uploading')
        const { imagePath } = await uploadReceiptImage(room.id, file)
        setUploadedPath(imagePath)
      }
      // 4–6: AI extraction via the Edge Function.
      setPhase('scanning')
      const seq = draftStore.startScan()
      const response = await extractReceipt(file, room.id, uploadedPath)
      // §8: stale-response protection — edits/room changes outrank late scans.
      const loaded = draftStore.loadFromScan(response.draft, seq)
      void loaded // false = superseded by a newer interaction; skip navigation
      setPhase('editing')
    } catch (err) {
      setPhase('error')
      setError(err.message)
      // uploadedPath is kept: retrying reuses the stored image.
    }
  }

  function startManualEntry() {
    // §5: manual mode builds a complete receipt without an image or Gemini.
    setError(null)
    draftStore.startManualEntry()
    setResult(null)
    setPhase('editing')
  }

  // ---- Access control states ----------------------------------------------
  if (!isLeader) {
    return (
      <Card>
        <h2 className="font-semibold">Receipt</h2>
        <p className="mt-1 text-sm text-ink-secondary">
          Only the leader uploads the receipt here. You&apos;ll claim your items
          in the Split tab once it&apos;s published.
        </p>
      </Card>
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

        {phase === 'editing' && draftStore.draft && (
          <>
            <ReceiptEditor
              draft={draftStore.draft}
              validation={draftStore.validation}
              confirmed={draftStore.confirmed}
              previewUrl={previewUrl}
              onMerchant={draftStore.updateMerchant}
              onAmount={draftStore.updateAmount}
              onAddItem={draftStore.addItem}
              onRemoveItem={draftStore.removeItem}
              onItem={draftStore.updateItem}
              onConfirm={() => {
                // Phase 4D connects the publication RPC; for now record the
                // confirmed draft visibly and keep it in room-scoped memory.
                draftStore.confirm()
                alert('Receipt draft confirmed — publishing to participants arrives in Phase 4D.')
              }}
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
