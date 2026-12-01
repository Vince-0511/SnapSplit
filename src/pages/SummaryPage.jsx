import Card from '../components/common/Card'
import StatusBadge from '../components/common/StatusBadge'
import { useRoom } from '../hooks/useRoom'
import { PAYMENT_STATUS, PAYMENT_STATUS_LABELS } from '../utils/constants'
import { formatMYR } from '../utils/currency'
import { sampleReceipt } from '../mocks/sampleReceipt'

/**
 * SummaryPage — read-only settlement summary for the whole room.
 * Mock figures match the worked example from the project spec:
 * total RM 103.40, leader share RM 27.50, expected repayments RM 75.90.
 */
const MOCK_SHARES_SEN = {
  'participant-mock-1': 2750,
  'participant-mock-2': 3190,
  'participant-mock-3': 2090,
  'participant-mock-4': 2310,
}

const MOCK_PAYMENT_STATUSES = {
  'participant-mock-2': PAYMENT_STATUS.PENDING_VERIFICATION,
  'participant-mock-3': PAYMENT_STATUS.VERIFIED,
  'participant-mock-4': PAYMENT_STATUS.UNPAID,
}

function SummaryPage() {
  const { participants, me, isMock } = useRoom()

  const total = sampleReceipt.totalSen
  const leaderShare = MOCK_SHARES_SEN[participants.find((p) => p.id === 'participant-mock-1')?.id] ?? 0
  const expectedRepayments = total - leaderShare
  const verified = participants
    .filter((p) => MOCK_PAYMENT_STATUSES[p.id] === PAYMENT_STATUS.VERIFIED)
    .reduce((sum, p) => sum + (MOCK_SHARES_SEN[p.id] ?? 0), 0)
  const outstanding = expectedRepayments - verified

  if (!isMock) {
    return (
      <Card>
        <h2 className="font-semibold">Settlement summary</h2>
        <p className="mt-1 text-sm text-warning">
          The settlement summary becomes available after bill locking (Phase 5).
        </p>
      </Card>
    )
  }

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
          {participants.map((participant) => (
            <li key={participant.id} className="flex items-center justify-between py-3">
              <span>
                <span className="font-medium">
                  {participant.nickname}
                  {participant.id === me?.id && <span className="text-ink-secondary"> (you)</span>}
                </span>
                <span className="block text-sm text-ink-secondary">{formatMYR(MOCK_SHARES_SEN[participant.id] ?? 0)}</span>
              </span>
              <StatusBadge
                tone={MOCK_PAYMENT_STATUSES[participant.id] === PAYMENT_STATUS.VERIFIED ? 'success'
                  : MOCK_PAYMENT_STATUSES[participant.id] === PAYMENT_STATUS.UNPAID ? 'neutral' : 'info'}
                label={participant.id === 'participant-mock-1'
                  ? 'Paid upfront' : PAYMENT_STATUS_LABELS[MOCK_PAYMENT_STATUSES[participant.id]]}
              />
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-ink-secondary">Mock demo — figures are sample data, not live calculations.</p>
      </Card>
    </div>
  )
}

export default SummaryPage
