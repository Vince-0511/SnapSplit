import { useState } from 'react'
import { Copy, Check, Upload, QrCode, TriangleAlert } from 'lucide-react'
import Button from '../components/common/Button'
import Card from '../components/common/Card'
import StatusBadge from '../components/common/StatusBadge'
import { useRoom } from '../hooks/useRoom'
import { PAYMENT_STATUS, PAYMENT_STATUS_LABELS, USE_MOCK_DATA } from '../utils/constants'
import { formatMYR } from '../utils/currency'
import { submitPaymentProof } from '../services/paymentService'

/**
 * PaymentPage — members see their final amount, the leader's DuitNow QR,
 * and submit payment proof. The leader sees everyone's verification status.
 * MOCK DEMO: the QR is a clearly-labelled non-payable placeholder, and
 * proof submission only updates local state.
 */

/** Fixed mock share per participant (matches samplePayments in mocks). */
const MOCK_SHARES_SEN = {
  'participant-mock-1': 2750, // Nadia (leader)
  'participant-mock-2': 3190,
  'participant-mock-3': 2090,
  'participant-mock-4': 2310,
}

function PaymentPage() {
  const { me, isLeader, participants, isMock } = useRoom()
  const [copied, setCopied] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [myStatus, setMyStatus] = useState(PAYMENT_STATUS.UNPAID)

  const myShare = MOCK_SHARES_SEN[me?.id] ?? 0

  async function copyAmount() {
    await navigator.clipboard.writeText((myShare / 100).toFixed(2))
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  async function handleProofUpload(event) {
    const file = event.target.files?.[0]
    if (!file) return
    setSubmitting(true)
    try {
      await submitPaymentProof('room-mock-001', me.id, file)
      setMyStatus(PAYMENT_STATUS.PENDING_VERIFICATION)
    } finally {
      setSubmitting(false)
    }
  }

  if (!isMock) {
    return (
      <Card>
        <h2 className="font-semibold">Payment settlement</h2>
        <p className="mt-1 text-sm text-warning">
          Payments open after the bill is locked (Phase 5) — nothing here is
          live yet. Never pay based on this screen in the current phase.
        </p>
      </Card>
    )
  }

  if (isLeader) {
    return (
      <div className="flex flex-col gap-4">
        <Card>
          <h2 className="font-semibold">Payment verification</h2>
          <p className="mt-1 text-sm text-ink-secondary">
            Review each member&apos;s payment proof against your banking app, then verify or reject.
          </p>
          <ul className="mt-3 divide-y divide-line">
            {participants
              .filter((participant) => participant.id !== me.id)
              .map((participant) => (
                <li key={participant.id} className="flex items-center justify-between py-3">
                  <span>
                    <span className="font-medium">{participant.nickname}</span>
                    <span className="block text-sm text-ink-secondary">
                      {formatMYR(MOCK_SHARES_SEN[participant.id] ?? 0)}
                    </span>
                  </span>
                  <StatusBadge tone="neutral" label="Proof upload: Phase 3" />
                </li>
              ))}
          </ul>
          <p className="mt-3 text-xs text-ink-secondary">
            Mock demo — leader verification controls arrive with the live backend (Phase 3).
          </p>
        </Card>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <h2 className="font-semibold">Your final amount</h2>
        <p className="mt-2 text-3xl font-bold text-primary">{formatMYR(myShare)}</p>
        <Button variant="secondary" className="mt-3" onClick={copyAmount}>
          {copied ? <Check aria-hidden="true" className="size-4" /> : <Copy aria-hidden="true" className="size-4" />}
          {copied ? 'Copied' : 'Copy amount'}
        </Button>
      </Card>

      <Card>
        <h2 className="font-semibold">Pay the leader</h2>
        {/* Clearly-labelled non-payable mock QR placeholder */}
        <div className="mt-3 flex flex-col items-center gap-2 rounded-xl border-2 border-dashed border-line bg-page p-6 text-center">
          <QrCode aria-hidden="true" className="size-24 text-ink-secondary/40" />
          <p className="text-xs font-semibold text-warning">MOCK PLACEHOLDER — not payable</p>
          <p className="text-xs text-ink-secondary">
            The leader&apos;s real DuitNow QR appears here after bill locking.
          </p>
        </div>
        <ol className="mt-4 list-decimal space-y-1 pl-5 text-sm text-ink-secondary">
          <li>Scan the leader&apos;s DuitNow QR with your banking or eWallet app.</li>
          <li>Check the recipient name, and enter exactly {formatMYR(myShare)}.</li>
          <li>Complete the payment, then upload your receipt screenshot below.</li>
        </ol>
        <p className="mt-3 flex items-start gap-1.5 text-sm text-warning">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          A submitted screenshot does not mean the leader has received the money —
          they verify each payment manually.
        </p>
        <label
          className={`mt-4 inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-dark ${submitting ? 'pointer-events-none opacity-50' : ''}`}
        >
          <Upload aria-hidden="true" className="size-4" />
          {submitting ? 'Uploading…' : 'Upload payment proof'}
          <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only"
            onChange={handleProofUpload} disabled={submitting} />
        </label>
        <p className="mt-2 text-sm">
          Status: <StatusBadge tone={myStatus === PAYMENT_STATUS.UNPAID ? 'neutral' : 'info'}
            label={PAYMENT_STATUS_LABELS[myStatus]} />
        </p>
        {USE_MOCK_DATA && (
          <p className="mt-2 text-xs text-ink-secondary">Mock demo — proof is not really uploaded.</p>
        )}
      </Card>
    </div>
  )
}

export default PaymentPage
