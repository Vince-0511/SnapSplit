import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Copy, Check, Upload, Download, QrCode, Image as ImageIcon, X, Clock,
} from 'lucide-react'
import Button from '../components/common/Button'
import Card from '../components/common/Card'
import Modal from '../components/common/Modal'
import NextStepCard from '../components/common/NextStepCard'
import StatusBadge from '../components/common/StatusBadge'
import LoadingSpinner from '../components/common/LoadingSpinner'
import { useRoom } from '../hooks/useRoom'
import { formatMYR } from '../utils/currency'
import { USE_MOCK_DATA, PAYMENT_STATUS, PAYMENT_STATUS_LABELS } from '../utils/constants'
import { supabase } from '../lib/supabase'
import {
  getPaymentsForRoom, uploadPaymentProof, submitPaymentProof,
  getProofSignedUrl, verifyPayment, completeRoom,
} from '../services/paymentService'

/**
 * PaymentPage — live payment settlement (Phase 6A/6B).
 * Before lock: friendly message + link back to Split.
 * After lock: leader QR upload + member payable view.
 * Phase 6B: member proof upload/submit/replacement, leader verification
 * interface with confirm dialogs, settlement totals, room completion.
 * SnapSplit does not process, hold or transfer money. An uploaded image
 * alone is not proof that funds were received — the leader must confirm
 * the actual incoming transaction in their bank or e-wallet.
 */

const QR_BUCKET = 'room-qr'
const MAX_QR_BYTES = 5 * 1024 * 1024

function paymentTone(status) {
  if (status === PAYMENT_STATUS.VERIFIED) return 'success'
  if (status === PAYMENT_STATUS.REJECTED) return 'error'
  if (status === PAYMENT_STATUS.PENDING_VERIFICATION) return 'info'
  return 'neutral'
}

function PaymentPage() {
  const { room, participants, me, isLeader, isMock } = useRoom()
  const [loading, setLoading] = useState(true)
  const [qrUrl, setQrUrl] = useState(null)
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState(null)
  const [uploadSuccess, setUploadSuccess] = useState(false)
  const [copied, setCopied] = useState(false)
  const [receiptTotalSen, setReceiptTotalSen] = useState(null)

  // Phase 6B: payments + proof selection/submission
  const [payments, setPayments] = useState([])
  const [proofFile, setProofFile] = useState(null) // { file, previewUrl }
  const [submitting, setSubmitting] = useState(false)
  const [proofError, setProofError] = useState(null)
  const submittingRef = useRef(false)

  // Leader verification state
  const [verifyTarget, setVerifyTarget] = useState(null) // participant
  const [rejectTarget, setRejectTarget] = useState(null)
  const [rejectReason, setRejectReason] = useState('')
  const [actionPending, setActionPending] = useState(false)
  const [actionError, setActionError] = useState(null)
  const [proofViews, setProofViews] = useState({}) // participantId -> signedUrl
  const [previewTarget, setPreviewTarget] = useState(null) // participant
  const [previewState, setPreviewState] = useState('loading') // loading|ready|error
  const actionPendingRef = useRef(false)

  const roomId = room?.id
  const leaderId = room?.leader_id
  const leaderParticipant = participants.find((p) => p.id === leaderId)
  const leaderName = leaderParticipant?.nickname ?? 'the leader'
  const members = participants.filter((p) => p.role !== 'LEADER')
  const payingMembers = members.filter((p) => (p.final_payable_sen ?? 0) > 0)
  const totalReceivable = payingMembers.reduce((s, p) => s + (p.final_payable_sen ?? 0), 0)
  const myParticipant = participants.find((p) => p.id === me?.id)
  const myPayable = myParticipant?.final_payable_sen ?? 0
  const isLocked = ['LOCKED', 'SETTLING', 'COMPLETED'].includes(room?.status)
  const isCompleted = room?.status === 'COMPLETED'

  const myPayment = payments.find((pay) => pay.participantId === me?.id) ?? null

  const verifiedCollection = payments
    .filter((pay) => pay.status === PAYMENT_STATUS.VERIFIED)
    .reduce((s, pay) => s + (pay.amountSen ?? 0), 0)
  const outstanding = totalReceivable - verifiedCollection
  const verifiedCount = payments.filter((pay) => pay.status === PAYMENT_STATUS.VERIFIED).length
  const settleProgress = payingMembers.length > 0
    ? Math.round((verifiedCount / payingMembers.length) * 100)
    : (isCompleted ? 100 : 0)

  // Payment status map for all participants (UNPAID = no row).
  const statusByParticipant = {}
  for (const p of participants) {
    const pay = payments.find((x) => x.participantId === p.id)
    statusByParticipant[p.id] = pay?.status ?? PAYMENT_STATUS.UNPAID
  }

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

  const loadPayments = useCallback(async () => {
    if (USE_MOCK_DATA || !roomId) return null
    try {
      const rows = await getPaymentsForRoom(roomId)
      setPayments(rows)
      return rows
    } catch {
      // Payment read failures surface through per-action errors; polling
      // keeps retrying.
      return null
    }
  }, [roomId])

  // Signed-URL cache for proofs the leader views; refreshed on poll only
  // when the proof path changed (avoids regenerating 5-min URLs every 4 s).
  const proofPathsRef = useRef({})
  const loadProofViews = useCallback(async (rows) => {
    if (USE_MOCK_DATA || !isLeader) return
    const pending = rows.filter(
      (pay) => pay.proofPath && pay.status === PAYMENT_STATUS.PENDING_VERIFICATION,
    )
    const next = {}
    for (const pay of pending) {
      if (proofPathsRef.current[pay.participantId] === pay.proofPath
        && proofViews[pay.participantId]) {
        next[pay.participantId] = proofViews[pay.participantId]
        continue
      }
      try {
        const url = await getProofSignedUrl(pay.proofPath)
        if (url) next[pay.participantId] = url
      } catch {
        // Signed URL failures leave the entry absent; leader can retry.
      }
    }
    proofPathsRef.current = Object.fromEntries(pending.map((pay) => [pay.participantId, pay.proofPath]))
    setProofViews(next)
    return next
  }, [isLeader, proofViews])

  // Fetch a fresh signed URL for one participant (used on open and when an
  // expired URL fails to load).
  const refreshOneProof = useCallback(async (participantId, path) => {
    setPreviewState('loading')
    try {
      const url = await getProofSignedUrl(path)
      if (url) {
        setProofViews((prev) => ({ ...prev, [participantId]: url }))
        proofPathsRef.current = { ...proofPathsRef.current, [participantId]: path }
        setPreviewState('ready')
      } else {
        setPreviewState('error')
      }
    } catch {
      setPreviewState('error')
    }
  }, [])

  useEffect(() => {
    if (!USE_MOCK_DATA && roomId && isLocked) {
      const t = setTimeout(() => {
        loadPayments()
          .then((rows) => loadProofViews(rows ?? []))
          .finally(() => loadQr())
          .finally(() => setLoading(false))
      }, 0)
      const interval = setInterval(() => {
        if (document.visibilityState === 'visible') {
          loadQr()
          // Pass the fresh rows, not the stale closure value.
          loadPayments().then((rows) => loadProofViews(rows ?? []))
        }
      }, 5000)
      return () => { clearTimeout(t); clearInterval(interval) }
    }
    const t = setTimeout(() => setLoading(false), 0)
    return () => clearTimeout(t)
    // loadProofViews reads the latest payments via its own closure; the
    // interval callback re-invokes it each tick against current state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, isLocked, loadQr, loadPayments])

  // Cleanup object URLs for the selected proof preview
  useEffect(() => () => {
    if (proofFile?.previewUrl) URL.revokeObjectURL(proofFile.previewUrl)
  }, [proofFile])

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
    } else if (bytes[0] === 0x89 && bytes[1] === 0x50) {
      ext = 'png'; mime = 'image/png'
    } else if (String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF'
      && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') {
      ext = 'webp'; mime = 'image/webp'
    }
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
    } catch {
      setUploadError('The QR image could not be uploaded. Please try again.')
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

  // ----- Phase 6B: member proof selection and submission -----

  function selectProof(event) {
    const file = event.target.files?.[0]
    if (!file) return
    setProofError(null)
    if (file.size === 0) {
      setProofError('The image file is empty.')
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      setProofError('The image is too large (max 5 MB).')
      return
    }
    if (proofFile?.previewUrl) URL.revokeObjectURL(proofFile.previewUrl)
    setProofFile({ file, previewUrl: URL.createObjectURL(file) })
  }

  function removeProof() {
    if (proofFile?.previewUrl) URL.revokeObjectURL(proofFile.previewUrl)
    setProofFile(null)
    setProofError(null)
  }

  async function handleSubmitProof() {
    if (submittingRef.current || !proofFile || !roomId) return
    submittingRef.current = true
    setSubmitting(true)
    setProofError(null)
    try {
      const path = await uploadPaymentProof(roomId, me.id, proofFile.file)
      await submitPaymentProof(roomId, path)
      // Submitted: clear the selection; the new state arrives via polling.
      removeProof()
      await loadPayments()
    } catch (err) {
      // Recoverable error: keep the selected image so the member can retry
      // without re-picking the file.
      setProofError(err.message)
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  // ----- Phase 6B: leader verification actions -----

  async function runLeaderAction(fn) {
    if (actionPendingRef.current) return
    actionPendingRef.current = true
    setActionPending(true)
    setActionError(null)
    try {
      await fn()
      await loadPayments()
    } catch (err) {
      setActionError(err.message)
    } finally {
      actionPendingRef.current = false
      setActionPending(false)
    }
  }

  if (!isLocked && !isMock) {
    return (
      <NextStepCard
        title="Waiting for the bill to lock"
        description={isLeader
          ? 'Payment opens once you lock the bill on the Split tab — after every item is claimed and confirmed.'
          : 'Payment opens once the leader locks the bill. Check the Split tab to confirm your share.'}
        actionLabel="Go to Split"
        onAction={() => { window.location.href = `${window.location.pathname.replace('/payment', '')}/split` }}
      />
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

  // ----- LEADER VIEW -----
  if (isLeader) {
    return (
      <div className="flex flex-col gap-4">
        <Card>
          <h2 className="font-semibold">Payment settlement</h2>
          <dl className="mt-3 space-y-1 text-sm">
            <div className="flex justify-between"><dt className="text-ink-secondary">Total restaurant bill</dt><dd className="font-semibold">{formatMYR(receiptTotalSen ?? 0)}</dd></div>
            <div className="flex justify-between"><dt className="text-ink-secondary">Your consumption share</dt><dd>{formatMYR(myParticipant?.final_share_sen ?? 0)}</dd></div>
            <div className="flex justify-between font-semibold text-primary"><dt>Total expected from members</dt><dd>{formatMYR(totalReceivable)}</dd></div>
            <div className="flex justify-between"><dt className="text-ink-secondary">Verified collection</dt><dd className="font-medium text-success">{formatMYR(verifiedCollection)}</dd></div>
            <div className="flex justify-between"><dt className="text-ink-secondary">Outstanding</dt><dd className="font-medium text-warning">{formatMYR(outstanding)}</dd></div>
            <div className="flex justify-between"><dt className="text-ink-secondary">Verified payments</dt><dd>{verifiedCount}/{payingMembers.length}</dd></div>
          </dl>
          <div className="mt-3">
            <div className="flex justify-between text-xs text-ink-secondary">
              <span>Settlement progress</span><span>{settleProgress}%</span>
            </div>
            <div className="mt-1 h-2 w-full rounded-full bg-primary-soft">
              <div className="h-2 rounded-full bg-primary transition-all" style={{ width: `${settleProgress}%` }} />
            </div>
          </div>
          {isCompleted && (
            <p className="mt-3 flex items-center gap-1.5 font-medium text-success">
              <Check aria-hidden="true" className="size-4" /> All settled!
            </p>
          )}
        </Card>

        <Card>
          <div className="flex items-center justify-between">
            <h3 className="font-semibold">Member payments</h3>
          </div>
          {payments.length === 0 && payingMembers.length > 0 && !isCompleted && (
            <p className="mt-1 text-sm text-ink-secondary">
              Waiting for the first payment proof — members submit after paying
              via your QR.
            </p>
          )}
          <p className="mt-1 text-xs text-warning">
            An uploaded image is NOT proof of payment — verify each transaction
            in your bank or e-wallet app before verifying.
          </p>
          {actionError && <p role="alert" className="mt-2 text-sm text-error">{actionError}</p>}
          <ul className="mt-2 divide-y divide-line">
            {members.map((m) => {
              const status = statusByParticipant[m.id]
              const pay = payments.find((x) => x.participantId === m.id)
              const zeroPayable = (m.final_payable_sen ?? 0) === 0
              return (
                <li key={m.id} className="py-3">
                  <div className="flex items-center justify-between">
                    <span className="font-medium">{m.nickname}</span>
                    <span className="flex items-center gap-2">
                      <span className="font-semibold">{formatMYR(m.final_payable_sen ?? 0)}</span>
                      <StatusBadge
                        size="sm"
                        tone={zeroPayable ? 'neutral' : paymentTone(status)}
                        label={zeroPayable ? 'No payment required' : PAYMENT_STATUS_LABELS[status]}
                      />
                    </span>
                  </div>
                  {!zeroPayable && status === PAYMENT_STATUS.PENDING_VERIFICATION && (
                    <div className="mt-2 rounded-xl bg-primary-soft/40 p-3">
                      <button type="button"
                        className="flex items-center gap-1.5 text-sm font-medium text-primary hover:underline disabled:text-ink-secondary disabled:no-underline"
                        disabled={!proofViews[m.id]}
                        onClick={() => {
                          setPreviewTarget(m)
                          refreshOneProof(m.id, pay.proofPath)
                        }}>
                        {proofViews[m.id]
                          ? <><ImageIcon aria-hidden="true" className="size-4" /> View payment proof</>
                          : <><Clock aria-hidden="true" className="size-4" /> Proof image loading…</>}
                      </button>
                      <div className="mt-2 flex gap-2">
                        <Button size="sm" disabled={actionPending}
                          onClick={() => setVerifyTarget(m)}>
                          <Check aria-hidden="true" className="size-4" /> Verify
                        </Button>
                        <Button size="sm" variant="secondary" disabled={actionPending}
                          onClick={() => { setRejectTarget(m); setRejectReason('') }}>
                          Reject
                        </Button>
                      </div>
                    </div>
                  )}
                  {!zeroPayable && status === PAYMENT_STATUS.REJECTED && pay?.rejectionReason && (
                    <p className="mt-1 text-xs text-ink-secondary">
                      Rejected: {pay.rejectionReason} — {m.nickname} can resubmit.
                    </p>
                  )}
                </li>
              )
            })}
          </ul>
          {room?.status === 'SETTLING' && (
            <Button variant="secondary" size="sm" className="mt-3" disabled={actionPending}
              onClick={() => runLeaderAction(async () => {
                await completeRoom(roomId)
              })}>
              Complete room
            </Button>
          )}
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

        {/* Payment proof preview modal */}
        {previewTarget && (
          <Modal isOpen onClose={() => setPreviewTarget(null)}
            title={`Payment proof — ${previewTarget.nickname}`}>
            <p className="text-sm text-ink-secondary">
              Amount claimed: <span className="font-medium text-ink">
                {formatMYR(previewTarget.final_payable_sen ?? 0)}</span>.
              {' '}An image alone is not proof of payment — confirm the actual
              incoming transaction in your bank or e-wallet.
            </p>
            {previewState === 'loading' && (
              <div className="mt-3 flex items-center justify-center gap-2 rounded-xl border border-line py-10 text-sm text-ink-secondary">
                <span aria-hidden="true"
                  className="size-5 animate-spin rounded-full border-4 border-primary-soft border-t-primary" />
                Loading proof image…
              </div>
            )}
            {previewState === 'error' && (
              <div role="alert" className="mt-3 rounded-xl bg-error/10 p-3 text-sm text-error">
                The proof image could not be loaded (the secure link may have
                expired).
                <Button size="sm" variant="secondary" className="mt-2"
                  onClick={() => refreshOneProof(previewTarget.id,
                    payments.find((x) => x.participantId === previewTarget.id)?.proofPath)}>
                  Try again
                </Button>
              </div>
            )}
            {previewState === 'ready' && proofViews[previewTarget.id] && (
              <img src={proofViews[previewTarget.id]} alt={`Payment proof from ${previewTarget.nickname}`}
                className="mt-3 max-h-96 w-auto rounded-xl border border-line"
                onError={() => setPreviewState('error')} />
            )}
            <div className="mt-3 flex justify-end">
              <Button variant="secondary" onClick={() => setPreviewTarget(null)}>Close</Button>
            </div>
          </Modal>
        )}

        {/* Verify confirmation dialog */}
        {verifyTarget && (
          <Modal isOpen onClose={() => setVerifyTarget(null)} title={`Verify ${verifyTarget.nickname}'s payment?`}>
            <p className="text-sm text-ink-secondary">
              Confirm that you have actually received
              {' '}<span className="font-medium text-ink">{formatMYR(verifyTarget.final_payable_sen ?? 0)}</span>
              {' '}in your bank or e-wallet. An uploaded image alone is not proof
              that funds were received.
            </p>
            <div className="mt-3 flex gap-2 justify-end">
              <Button variant="secondary" onClick={() => setVerifyTarget(null)}>Cancel</Button>
              <Button disabled={actionPending} onClick={() => {
                const target = verifyTarget
                setVerifyTarget(null)
                runLeaderAction(async () => {
                  await verifyPayment(roomId, target.id, 'verify')
                })
              }}>
                <Check aria-hidden="true" className="size-4" /> Verify payment
              </Button>
            </div>
          </Modal>
        )}

        {/* Reject dialog with required reason */}
        {rejectTarget && (
          <Modal isOpen onClose={() => setRejectTarget(null)} title={`Reject ${rejectTarget.nickname}'s payment?`}>
            <p className="text-sm text-ink-secondary">
              {rejectTarget.nickname} will see your reason and can submit a
              replacement proof.
            </p>
            <label className="mt-3 block text-sm font-medium" htmlFor="reject-reason">
              Reason (required)
            </label>
            <textarea
              id="reject-reason"
              className="mt-1 w-full rounded-xl border border-line p-2 text-sm"
              rows={3}
              maxLength={500}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="e.g. The transferred amount doesn't match your share"
            />
            <div className="mt-3 flex gap-2 justify-end">
              <Button variant="secondary" onClick={() => setRejectTarget(null)}>Cancel</Button>
              <Button disabled={actionPending || rejectReason.trim() === ''}
                onClick={() => {
                  const target = rejectTarget
                  const reason = rejectReason.trim()
                  setRejectTarget(null)
                  runLeaderAction(async () => {
                    await verifyPayment(roomId, target.id, 'reject', reason)
                  })
                }}>
                Reject payment
              </Button>
            </div>
          </Modal>
        )}
      </div>
    )
  }

  // ----- MEMBER VIEW -----
  const qrFileName = `snapsplit-qr-${room?.code}.png`
  const myStatus = statusByParticipant[me?.id]
  const canSubmitProof = myPayable > 0
    && (myStatus === PAYMENT_STATUS.UNPAID || myStatus === PAYMENT_STATUS.REJECTED)
  const rejectedPayment = myStatus === PAYMENT_STATUS.REJECTED ? myPayment : null

  return (
    <div className="flex flex-col gap-4">
      {isCompleted && (
        <Card>
          <h2 className="font-semibold flex items-center gap-1.5 text-success">
            <Check aria-hidden="true" className="size-5" /> All settled!
          </h2>
          <p className="mt-1 text-sm text-ink-secondary">
            Every payment has been verified. Thanks for dining together!
          </p>
        </Card>
      )}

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
            <div className="mt-3">
              <StatusBadge
                tone={paymentTone(myStatus)}
                label={PAYMENT_STATUS_LABELS[myStatus]}
              />
            </div>
            {rejectedPayment?.rejectionReason && (
              <p role="alert" className="mt-2 rounded-xl bg-error/10 p-3 text-sm text-error">
                Your payment was rejected: {rejectedPayment.rejectionReason}.
                Please submit a replacement proof below.
              </p>
            )}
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
              <li>Complete the transfer, then upload your payment receipt below.</li>
            </ol>
            <p className="mt-2 text-xs text-warning">
              Payment is made externally through your own bank or e-wallet —
              SnapSplit never processes money.
            </p>
          </Card>

          <Card>
            <h3 className="font-semibold">Payment proof</h3>
            {myStatus === PAYMENT_STATUS.PENDING_VERIFICATION && (
              <p className="mt-1 flex items-center gap-1.5 text-sm text-info">
                <Clock aria-hidden="true" className="size-4" />
                Submitted — waiting for {leaderName} to verify your payment.
              </p>
            )}
            {myStatus === PAYMENT_STATUS.VERIFIED && (
              <p className="mt-1 flex items-center gap-1.5 text-sm text-success">
                <Check aria-hidden="true" className="size-4" />
                Your payment was verified by {leaderName}. Thank you!
              </p>
            )}
            {canSubmitProof && (
              <>
                {myStatus === PAYMENT_STATUS.REJECTED && (
                  <p className="mt-1 text-sm text-warning">
                    Submit a replacement proof for {leaderName} to verify.
                  </p>
                )}
                {proofFile ? (
                  <div className="mt-3">
                    <img src={proofFile.previewUrl} alt="Selected payment proof preview"
                      className="max-h-64 rounded-xl border border-line" />
                    <div className="mt-2 flex gap-2">
                      <Button size="sm" variant="secondary" disabled={submitting}
                        onClick={() => {
                          document.getElementById('proof-file-input')?.click()
                        }}>
                        <ImageIcon aria-hidden="true" className="size-4" /> Replace
                      </Button>
                      <Button size="sm" variant="secondary" disabled={submitting}
                        onClick={removeProof}>
                        <X aria-hidden="true" className="size-4" /> Remove
                      </Button>
                    </div>
                  </div>
                ) : (
                  <label
                    className="mt-3 flex min-h-24 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-line px-4 py-5 text-sm font-medium text-ink hover:border-primary hover:bg-primary-soft/40"
                    aria-label="Select payment proof image"
                  >
                    <Upload aria-hidden="true" className="size-6 text-primary" />
                    Choose transaction receipt image
                    <span className="text-xs font-normal text-ink-secondary">Camera or gallery · JPEG, PNG or WebP · max 5 MB</span>
                    <input id="proof-file-input" type="file"
                      accept="image/jpeg,image/png,image/webp" className="sr-only"
                      onChange={selectProof} disabled={submitting} />
                  </label>
                )}
                {proofError && <p role="alert" className="mt-2 text-sm text-error">{proofError}</p>}
                {proofFile && (
                  <Button className="mt-3" disabled={submitting} onClick={handleSubmitProof}>
                    {submitting ? 'Submitting…' : 'Submit payment proof'}
                  </Button>
                )}
              </>
            )}
          </Card>
        </>
      )}
    </div>
  )
}

export default PaymentPage
