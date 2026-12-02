import { useCallback, useEffect, useState } from 'react'
import {
  Copy, Check, Upload, Download, QrCode, Lock,
} from 'lucide-react'
import Button from '../components/common/Button'
import Card from '../components/common/Card'
import LoadingSpinner from '../components/common/LoadingSpinner'
import { useRoom } from '../hooks/useRoom'
import { formatMYR } from '../utils/currency'
import { USE_MOCK_DATA } from '../utils/constants'
import { supabase } from '../lib/supabase'

/**
 * PaymentPage — live payment settlement (Phase 6A).
 * Before lock: friendly message + link back to Split.
 * After lock: leader QR upload + member payable view.
 * SnapSplit does not process, hold or transfer money.
 */

const QR_BUCKET = 'room-qr'
const MAX_QR_BYTES = 5 * 1024 * 1024

function PaymentPage() {
  const { room, participants, me, isLeader, isMock } = useRoom()
  const [loading, setLoading] = useState(true)
  const [qrUrl, setQrUrl] = useState(null)
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState(null)
  const [uploadSuccess, setUploadSuccess] = useState(false)
  const [copied, setCopied] = useState(false)
  const [receiptTotalSen, setReceiptTotalSen] = useState(null)

  const roomId = room?.id
  const leaderId = room?.leader_id
  const leaderParticipant = participants.find((p) => p.id === leaderId)
  const leaderName = leaderParticipant?.nickname ?? 'the leader'
  const members = participants.filter((p) => p.role !== 'LEADER')
  const totalReceivable = members.reduce((s, p) => s + (p.final_payable_sen ?? 0), 0)
  const myParticipant = participants.find((p) => p.id === me?.id)
  const myPayable = myParticipant?.final_payable_sen ?? 0
  const isLocked = ['LOCKED', 'SETTLING', 'COMPLETED'].includes(room?.status)

  const loadQr = useCallback(async () => {
    if (USE_MOCK_DATA || !roomId) return
    try {
      // Fetch the receipt total for the locked summary
      const { data: rcpt } = await supabase
        .from('receipts')
        .select('total_sen')
        .eq('room_id', roomId)
        .eq('status', 'published')
        .maybeSingle()
      if (rcpt?.total_sen !== null && rcpt?.total_sen !== undefined) {
        setReceiptTotalSen(rcpt.total_sen)
      }
      const { data: roomData } = await supabase
        .from('rooms')
        .select('payment_qr_path')
        .eq('id', roomId)
        .maybeSingle()
      if (roomData?.payment_qr_path) {
        const path = roomData.payment_qr_path.replace(/^room-qr\//, '')
        const { data: signed } = await supabase.storage
          .from(QR_BUCKET)
          .createSignedUrl(path, 300)
        if (signed?.signedUrl) {
          setQrUrl(signed.signedUrl + `&t=${Date.now()}`)
        } else {
          setQrUrl(null)
        }
      } else {
        setQrUrl(null)
      }
    } catch {
      setQrUrl(null)
    }
  }, [roomId])

  useEffect(() => {
    if (!USE_MOCK_DATA && roomId && isLocked) {
      const t = setTimeout(() => {
        loadQr().finally(() => setLoading(false))
      }, 0)
      const interval = setInterval(() => {
        if (document.visibilityState === 'visible') loadQr()
      }, 5000)
      return () => { clearTimeout(t); clearInterval(interval) }
    }
    const t = setTimeout(() => setLoading(false), 0)
    return () => clearTimeout(t)
  }, [roomId, isLocked, loadQr])

  async function handleQrUpload(event) {
    const file = event.target.files?.[0]
    if (!file) return
    setUploadError(null)
    setUploadSuccess(false)
    if (file.size === 0) {
      setUploadError('The image file is empty.')
      return
    }
    if (file.size > MAX_QR_BYTES) {
      setUploadError('The image is too large (max 5 MB).')
      return
    }
    const buffer = await file.arrayBuffer()
    const bytes = new Uint8Array(buffer)
    let ext = null
    let mime = null
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      ext = 'jpg'; mime = 'image/jpeg'
    } else {
      const pngSig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
      if (pngSig.every((b, i) => bytes[i] === b)) { ext = 'png'; mime = 'image/png' }
    }
    if (
      String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' &&
      String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP'
    ) { ext = 'webp'; mime = 'image/webp' }
    if (!ext) {
      setUploadError('Unsupported format. Please upload a JPEG, PNG or WebP image.')
      return
    }
    setUploading(true)
    try {
      const fileId = crypto.randomUUID()
      const storagePath = `${roomId}/${fileId}.${ext}`
      const { error: uploadErr } = await supabase.storage
        .from(QR_BUCKET)
        .upload(storagePath, file, { contentType: mime, upsert: false })
      if (uploadErr) throw uploadErr
      // RPC-only architecture: rooms has no client UPDATE grants; the path
      // is persisted through the leader-only update_room_qr RPC (00012).
      const { error: updateErr } = await supabase.rpc('update_room_qr', {
        p_room_id: roomId,
        p_qr_path: `room-qr/${storagePath}`,
      })
      if (updateErr) throw updateErr
      setUploadSuccess(true)
      await loadQr()
    } catch (err) {
      if (/row-level security/i.test(err?.message ?? '')) {
        setUploadError('Only the room leader can upload the QR image.')
      } else {
        setUploadError('The QR image could not be uploaded. Please try again.')
      }
    } finally {
      setUploading(false)
    }
  }

  async function copyAmount() {
    const amount = isLeader ? totalReceivable : myPayable
    try {
      await navigator.clipboard.writeText((amount / 100).toFixed(2))
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard unavailable
    }
  }

  if (!isLocked && !isMock) {
    return (
      <Card>
        <h2 className="font-semibold">Payment</h2>
        <p className="mt-1 flex items-center gap-1.5 text-sm text-ink-secondary">
          <Lock aria-hidden="true" className="size-4" />
          Payment is available once the leader locks the bill on the Split tab.
        </p>
        <Button variant="secondary" className="mt-3"
          onClick={() => { window.location.href = `${window.location.pathname.replace('/payment', '')}/split` }}>
          Back to Split
        </Button>
      </Card>
    )
  }

  if (loading && !isMock) {
    return <LoadingSpinner label="Loading payment details…" />
  }

  if (isMock) {
    return (
      <Card>
        <h2 className="font-semibold">Payment</h2>
        <p className="mt-1 text-sm text-ink-secondary">
          Mock mode — payment is sample data. Bill locking and QR upload
          require live mode.
        </p>
      </Card>
    )
  }

  if (isLeader) {
    return (
      <div className="flex flex-col gap-4">
        <Card>
          <h2 className="font-semibold">Payment settlement</h2>
          <dl className="mt-3 space-y-1 text-sm">
            <div className="flex justify-between"><dt className="text-ink-secondary">Total restaurant bill</dt><dd className="font-semibold">{formatMYR(receiptTotalSen ?? 0)}</dd></div>
            <div className="flex justify-between"><dt className="text-ink-secondary">Your consumption share</dt><dd>{formatMYR(myParticipant?.final_share_sen ?? 0)}</dd></div>
            <div className="flex justify-between font-semibold text-primary"><dt>Total expected from members</dt><dd>{formatMYR(totalReceivable)}</dd></div>
          </dl>
        </Card>

        <Card>
          <h3 className="font-semibold">Members and payable amounts</h3>
          <ul className="mt-2 divide-y divide-line">
            {members.map((m) => (
              <li key={m.id} className="flex items-center justify-between py-2.5">
                <span className="font-medium">{m.nickname}</span>
                <span className="font-semibold">{formatMYR(m.final_payable_sen ?? 0)}</span>
              </li>
            ))}
          </ul>
        </Card>

        <Card>
          <h3 className="font-semibold">Your DuitNow QR</h3>
          <p className="mt-1 text-sm text-ink-secondary">
            Upload your personal DuitNow QR so members can pay you.
          </p>
          {qrUrl && (
            <img src={qrUrl} alt="DuitNow QR" className="mt-3 max-h-64 w-auto rounded-xl border border-line" />
          )}
          <label
            className={`mt-3 flex min-h-24 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-line px-4 py-5 text-sm font-medium text-ink hover:border-primary hover:bg-primary-soft/40 ${uploading ? 'pointer-events-none opacity-50' : ''}`}
            aria-label="Upload DuitNow QR image"
          >
            <Upload aria-hidden="true" className="size-6 text-primary" />
            {qrUrl ? 'Replace QR image' : 'Upload QR image'}
            <span className="text-xs font-normal text-ink-secondary">JPEG, PNG or WebP · max 5 MB</span>
            <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only"
              onChange={handleQrUpload} disabled={uploading} />
          </label>
          {uploading && <p className="mt-2 text-sm text-ink-secondary">Uploading…</p>}
          {uploadError && <p role="alert" className="mt-2 text-sm text-error">{uploadError}</p>}
          {uploadSuccess && (
            <p className="mt-2 flex items-center gap-1.5 text-sm text-success">
              <Check aria-hidden="true" className="size-4" /> QR uploaded successfully
            </p>
          )}
          <p className="mt-2 text-xs text-warning">
            Please confirm that the uploaded QR belongs to you.
          </p>
        </Card>
      </div>
    )
  }

  const qrFileName = `snapsplit-qr-${room?.code}.png`

  return (
    <div className="flex flex-col gap-4">
      {myPayable === 0 ? (
        <Card>
          <h2 className="font-semibold">No payment required</h2>
          <p className="mt-1 text-sm text-ink-secondary">
            Your share of this bill is RM 0.00 — no payment needed.
          </p>
        </Card>
      ) : (
        <>
          <Card>
            <h2 className="font-semibold">Your payment</h2>
            <p className="mt-1 text-sm text-ink-secondary">
              Pay <span className="font-medium text-ink">{leaderName}</span>:
            </p>
            <p className="mt-2 text-3xl font-bold text-primary">{formatMYR(myPayable)}</p>
            <Button variant="secondary" className="mt-2" onClick={copyAmount}>
              {copied ? <Check aria-hidden="true" className="size-4" /> : <Copy aria-hidden="true" className="size-4" />}
              {copied ? 'Copied' : 'Copy amount'}
            </Button>
          </Card>

          <Card>
            <h3 className="font-semibold">Scan to pay {leaderName}</h3>
            {qrUrl ? (
              <div className="mt-3 flex flex-col items-center">
                <img src={qrUrl} alt="DuitNow QR" className="max-h-72 rounded-xl border border-line" />
                <a href={qrUrl} download={qrFileName}
                  className="mt-2 inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline">
                  <Download aria-hidden="true" className="size-4" /> Save QR image
                </a>
              </div>
            ) : (
              <div className="mt-3 flex flex-col items-center gap-2 py-6 text-center">
                <QrCode aria-hidden="true" className="size-10 text-ink-secondary/50" />
                <p className="text-sm text-ink-secondary">
                  Waiting for {leaderName} to upload their QR code…
                </p>
              </div>
            )}
          </Card>

          <Card>
            <h3 className="font-semibold">How to pay</h3>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-ink-secondary">
              <li>Open your banking or eWallet app and scan the QR code above.</li>
              <li>Verify the recipient name is <span className="font-medium text-ink">{leaderName}</span> before confirming.</li>
              <li>Check that the amount is exactly <span className="font-medium text-ink">{formatMYR(myPayable)}</span>.</li>
              <li>Complete the transfer, then upload your payment receipt.</li>
            </ol>
            <p className="mt-2 text-xs text-warning">
              If your banking app doesn't support QR gallery import, scan the QR
              from another device or ask {leaderName} to show you the code.
            </p>
          </Card>
        </>
      )}
    </div>
  )
}

export default PaymentPage
