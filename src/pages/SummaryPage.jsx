import { useCallback, useEffect, useState } from 'react'
import { Check } from 'lucide-react'
import Card from '../components/common/Card'
import NextStepCard from '../components/common/NextStepCard'
import StatusBadge from '../components/common/StatusBadge'
import LoadingSpinner from '../components/common/LoadingSpinner'
import { useRoom } from '../hooks/useRoom'
import { formatMYR } from '../utils/currency'
import { USE_MOCK_DATA, PAYMENT_STATUS, PAYMENT_STATUS_LABELS } from '../utils/constants'
import { supabase } from '../lib/supabase'
import { getPaymentsForRoom } from '../services/paymentService'
import { sampleReceipt, samplePayments } from '../mocks/sampleReceipt'

/**
 * SummaryPage — read-only settlement summary for the whole room.
 * Live mode (Phase 6B): locked financial values from the published receipt
 * and persisted participant shares, plus live payment statuses. Private
 * proof images are never shown here — proof viewing lives on the leader's
 * Payment page only.
 *
 * Mock figures match the worked example from the project spec:
 * total RM 103.40, leader share RM 27.50, expected repayments RM 75.90.
 */

const MOCK_SHARES_SEN = {
  'participant-mock-1': 2750,
  'participant-mock-2': 3190,
  'participant-mock-3': 2090,
  'participant-mock-4': 2310,
}

function statusTone(status) {
  if (status === PAYMENT_STATUS.VERIFIED) return 'success'
  if (status === PAYMENT_STATUS.REJECTED) return 'error'
  if (status === PAYMENT_STATUS.PENDING_VERIFICATION) return 'info'
  return 'neutral'
}

function SummaryPage() {
  const { room, participants, me, isMock } = useRoom()
  const [receipt, setReceipt] = useState(null)
  const [payments, setPayments] = useState([])
  const [loading, setLoading] = useState(true)

  const roomId = room?.id
  const leaderId = room?.leader_id
  const isLocked = ['LOCKED', 'SETTLING', 'COMPLETED'].includes(room?.status)
  const isCompleted = room?.status === 'COMPLETED'

  const loadSummary = useCallback(async () => {
    if (USE_MOCK_DATA || !roomId || !isLocked) return
    try {
      const { data: rcpt } = await supabase
        .from('receipts')
        .select('merchant_name, total_sen')
        .eq('room_id', roomId)
        .eq('status', 'published')
        .maybeSingle()
      setReceipt(rcpt)
      const rows = await getPaymentsForRoom(roomId)
      setPayments(rows)
    } catch {
      // Keep prior state; polling retries.
    }
  }, [roomId, isLocked])

  useEffect(() => {
    if (USE_MOCK_DATA || !roomId || !isLocked) {
      const t0 = setTimeout(() => setLoading(false), 0)
      return () => clearTimeout(t0)
    }
    const t = setTimeout(() => loadSummary().finally(() => setLoading(false)), 0)
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') loadSummary()
    }, 5000)
    return () => { clearTimeout(t); clearInterval(interval) }
  }, [roomId, isLocked, loadSummary])

  // ---- Mock mode ----
  if (isMock) {
    const total = sampleReceipt.totalSen
    const leaderShare = MOCK_SHARES_SEN[participants.find((p) => p.id === 'participant-mock-1')?.id] ?? 0
    const expectedRepayments = total - leaderShare
    const verified = samplePayments
      .filter((pay) => pay.status === PAYMENT_STATUS.VERIFIED)
      .reduce((sum, pay) => sum + pay.amountSen, 0)
    const outstanding = expectedRepayments - verified
    return (
      <div className="flex flex-col gap-4">
        <Card>
          <h2 className="font-semibold">Settlement summary</h2>
          <dl className="mt-3 space-y-2 text-sm">
            <div className="flex justify-between"><dt className="text-ink-secondary">Total bill</dt><dd className="font-medium">{formatMYR(total)}</dd></div>
            <div className="flex justify-between"><dt className="text-ink-secondary">Leader&apos;s own share</dt><dd className="font-medium">{formatMYR(leaderShare)}</dd></div>
            <div className="flex justify-between"><dt className="text-ink-secondary">Expected repayments</dt><dd className="font-medium">{formatMYR(expectedRepayments)}</dd></div>
            <div className="flex justify-between"><dt className="text-ink-secondary">Verified repayments</dt><dd className="font-medium text-success">{formatMYR(verified)}</dd></div>
            <div className="flex justify-between border-t border-line pt-2"><dt className="font-semibold">Outstanding</dt><dd className="font-semibold text-warning">{formatMYR(outstanding)}</dd></div>
          </dl>
        </Card>
        <Card>
          <h2 className="font-semibold">Payment status by participant</h2>
          <ul className="mt-3 divide-y divide-line">
            {participants.map((participant) => {
              const pay = samplePayments.find((x) => x.participantId === participant.id)
              return (
                <li key={participant.id} className="flex items-center justify-between py-3">
                  <span>
                    <span className="font-medium">
                      {participant.nickname}
                      {participant.id === me?.id && <span className="text-ink-secondary"> (you)</span>}
                    </span>
                    <span className="block text-sm text-ink-secondary">{formatMYR(MOCK_SHARES_SEN[participant.id] ?? 0)}</span>
                  </span>
                  <StatusBadge
                    tone={statusTone(pay?.status)}
                    label={participant.id === 'participant-mock-1'
                      ? 'Paid upfront' : PAYMENT_STATUS_LABELS[pay?.status ?? PAYMENT_STATUS.UNPAID]}
                  />
                </li>
              )
            })}
          </ul>
          <p className="mt-3 text-xs text-ink-secondary">Mock demo — figures are sample data, not live calculations.</p>
        </Card>
      </div>
    )
  }

  // ---- Live mode ----
  if (loading) {
    return <LoadingSpinner label="Loading settlement summary…" />
  }

  if (!isLocked) {
    return (
      <NextStepCard
        title="Waiting for the bill to lock"
        description="The settlement summary becomes available after the leader locks the bill on the Split tab."
        actionLabel="Go to Split"
        onAction={() => { window.location.href = `${window.location.pathname.replace('/summary', '')}/split` }}
      />
    )
  }

  const leader = participants.find((p) => p.id === leaderId)
  const leaderShare = leader?.final_share_sen ?? 0
  const payingMembers = participants.filter((p) => p.role !== 'LEADER' && (p.final_payable_sen ?? 0) > 0)
  const totalExpected = payingMembers.reduce((s, p) => s + (p.final_payable_sen ?? 0), 0)
  const verifiedCollection = payments
    .filter((pay) => pay.status === PAYMENT_STATUS.VERIFIED)
    .reduce((s, pay) => s + (pay.amountSen ?? 0), 0)
  const outstanding = totalExpected - verifiedCollection
  const verifiedCount = payments.filter((pay) => pay.status === PAYMENT_STATUS.VERIFIED).length
  const progress = payingMembers.length > 0
    ? Math.round((verifiedCount / payingMembers.length) * 100)
    : (isCompleted ? 100 : 0)

  return (
    <div className="flex flex-col gap-4">
      {isCompleted && (
        <Card className="border border-success/30 bg-green-50">
          <h2 className="font-semibold flex items-center gap-1.5 text-success">
            <Check aria-hidden="true" className="size-5" /> All settled!
          </h2>
          <p className="mt-1 text-sm text-ink-secondary">
            Every payment has been verified by {leader?.nickname ?? 'the leader'}.
          </p>
          <p className="mt-2 text-sm">
            <span className="text-ink-secondary">Final bill: </span>
            <span className="font-bold">{formatMYR(receipt?.total_sen ?? 0)}</span>
            <span className="text-ink-secondary"> · collected: </span>
            <span className="font-bold text-success">
              {formatMYR(payments
                .filter((pay) => pay.status === PAYMENT_STATUS.VERIFIED)
                .reduce((s, pay) => s + (pay.amountSen ?? 0), 0))}
            </span>
          </p>
        </Card>
      )}

      <Card>
        <h2 className="font-semibold">Settlement summary</h2>
        <dl className="mt-3 space-y-2 text-sm">
          <div className="flex justify-between"><dt className="text-ink-secondary">Room</dt><dd className="font-medium">{room?.name}</dd></div>
          <div className="flex justify-between"><dt className="text-ink-secondary">Merchant</dt><dd className="font-medium">{receipt?.merchant_name ?? '—'}</dd></div>
          <div className="flex justify-between"><dt className="text-ink-secondary">Total restaurant bill</dt><dd className="font-medium">{formatMYR(receipt?.total_sen ?? 0)}</dd></div>
          <div className="flex justify-between"><dt className="text-ink-secondary">Leader&apos;s own consumption share</dt><dd className="font-medium">{formatMYR(leaderShare)}</dd></div>
          <div className="flex justify-between"><dt className="text-ink-secondary">Total expected collection</dt><dd className="font-medium text-primary">{formatMYR(totalExpected)}</dd></div>
          <div className="flex justify-between"><dt className="text-ink-secondary">Verified collection</dt><dd className="font-medium text-success">{formatMYR(verifiedCollection)}</dd></div>
          <div className="flex justify-between border-t border-line pt-2"><dt className="font-semibold">Outstanding</dt><dd className="font-semibold text-warning">{formatMYR(outstanding)}</dd></div>
        </dl>
        <div className="mt-3">
          <div className="flex justify-between text-xs text-ink-secondary">
            <span>Completion progress</span><span>{progress}%</span>
          </div>
          <div className="mt-1 h-2 w-full rounded-full bg-primary-soft">
            <div className="h-2 rounded-full bg-primary transition-all" style={{ width: `${progress}%` }} />
          </div>
        </div>
      </Card>

      <Card>
        <h2 className="font-semibold">Participant settlement status</h2>
        <ul className="mt-3 divide-y divide-line">
          {participants.map((p) => {
            const pay = payments.find((x) => x.participantId === p.id)
            const zeroPayable = (p.final_payable_sen ?? 0) === 0
            const isLeaderRow = p.id === leaderId
            return (
              <li key={p.id} className="flex items-center justify-between py-3">
                <span>
                  <span className="font-medium">
                    {p.nickname}
                    {p.id === me?.id && <span className="text-ink-secondary"> (you)</span>}
                  </span>
                  <span className="block text-sm text-ink-secondary">
                    {isLeaderRow
                      ? `${formatMYR(p.final_share_sen ?? 0)} paid upfront`
                      : `${formatMYR(p.final_share_sen ?? 0)} · payable ${formatMYR(p.final_payable_sen ?? 0)}`}
                  </span>
                </span>
                <StatusBadge
                  tone={isLeaderRow ? 'info'
                    : zeroPayable ? 'neutral' : statusTone(pay?.status)}
                  label={isLeaderRow ? 'Leader'
                    : zeroPayable ? 'No payment required'
                      : PAYMENT_STATUS_LABELS[pay?.status ?? PAYMENT_STATUS.UNPAID]}
                />
              </li>
            )
          })}
        </ul>
        <p className="mt-3 text-xs text-ink-secondary">
          Payment proof images are private — only the payer and the leader can view them.
        </p>
      </Card>
    </div>
  )
}

export default SummaryPage
