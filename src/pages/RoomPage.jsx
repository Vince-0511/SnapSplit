import { Crown, RefreshCw, User } from 'lucide-react'
import Card from '../components/common/Card'
import EmptyState from '../components/common/EmptyState'
import StatusBadge from '../components/common/StatusBadge'
import { useRoom } from '../hooks/useRoom'
import { PARTICIPANT_ROLE } from '../utils/constants'

/**
 * RoomPage — the room lobby: participants, status and the next action.
 * Role indicators are UX only; database authorization remains authoritative.
 */
function RoomPage() {
  const { participants, me, isLeader, isMock, refresh } = useRoom()

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">Participants ({participants.length})</h2>
          <button type="button" onClick={refresh}
            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-primary hover:bg-primary-soft">
            <RefreshCw aria-hidden="true" className="size-3.5" /> Refresh
          </button>
        </div>
        {participants.length === 0 ? (
          <EmptyState icon={User} title="Nobody here yet"
            description="Share the invitation link with your friends." />
        ) : (
          <ul className="mt-3 divide-y divide-line">
            {participants.map((participant) => (
              <li key={participant.id} className="flex items-center justify-between py-2.5">
                <span className="flex items-center gap-2 font-medium">
                  {participant.role === PARTICIPANT_ROLE.LEADER && (
                    <Crown aria-label="Room leader" className="size-4 text-warning" />
                  )}
                  {participant.nickname}
                  {participant.id === me?.id && (
                    <span className="rounded-full bg-primary-soft px-2 py-0.5 text-xs font-medium text-primary-dark">
                      you
                    </span>
                  )}
                </span>
                <span className="flex items-center gap-2">
                  {participant.role === PARTICIPANT_ROLE.LEADER && (
                    <span className="text-xs text-ink-secondary">paid the bill</span>
                  )}
                  <StatusBadge
                    tone={participant.confirmed ? 'success' : 'neutral'}
                    label={participant.confirmed ? 'Confirmed' : 'Selecting'}
                  />
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <h2 className="font-semibold">Next step</h2>
        <p className="mt-1 text-sm text-ink-secondary">
          {isLeader
            ? 'Go to the Receipt tab to prepare the bill. Upload the receipt, then publish it so everyone can claim their items.'
            : 'Wait for the leader to publish the receipt. You will be able to claim your items in the Split tab.'}
        </p>
        {isMock && (
          <p className="mt-2 text-xs text-ink-secondary">
            Mock demo — participant data is sample data.
          </p>
        )}
      </Card>
    </div>
  )
}

export default RoomPage
