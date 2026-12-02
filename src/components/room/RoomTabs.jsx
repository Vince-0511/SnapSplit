import { NavLink } from 'react-router-dom'
import { Home, ReceiptText, Divide, Wallet, ChartPie } from 'lucide-react'
import { ROOM_STATUS } from '../../utils/constants'

/**
 * RoomTabs — the room step navigation.
 *
 * Visual states per tab:
 *  - active: solid green (aria-current via NavLink's end/isActive)
 *  - done:   soft green check — the workflow stage has been completed
 *  - upcoming: muted grey with a small dot — still navigable (the existing
 *    "not available yet" screens remain the tab content), so links are NEVER
 *    aria-disabled; the dot + muted style simply communicates prerequisite
 *    ordering. Workflow states derive ONLY from room.status and receipt
 *    availability — no new restrictions are introduced.
 *
 * Tab layout fits 320px: icons + compact labels in an evenly divided row
 * (grid) instead of a horizontally scrolling pill row, so nothing clips.
 */

const STEPS = [
  { path: '', label: 'Lobby', icon: Home },
  { path: 'receipt', label: 'Receipt', icon: ReceiptText },
  { path: 'split', label: 'Split', icon: Divide },
  { path: 'payment', label: 'Payment', icon: Wallet },
  { path: 'summary', label: 'Summary', icon: ChartPie },
]

/**
 * Which steps are already "done" for the current room status.
 * A step is done when the room has moved PAST its main purpose.
 */
function stepState(status, index) {
  // Order: lobby < receipt < split < payment < summary
  const stageOf = {
    WAITING: 0, // lobby only; receipt not yet published
    SELECTING: 1, // receipt published; claiming in progress
    LOCKED: 2, // bill locked; payment pending
    SETTLING: 3, // proofs arriving; verification in progress
    COMPLETED: 4,
  }
  const stage = stageOf[status] ?? 0
  return index <= stage ? 'done' : 'upcoming'
}

function RoomTabs({ roomCode, roomStatus, receiptPublished = false }) {
  // Receipt is visually "done" once published even while still SELECTING.
  const state = STEPS.map((_, index) => stepState(roomStatus, index))
  if (receiptPublished && roomStatus === ROOM_STATUS.SELECTING) {
    state[1] = 'done'
    state[2] = 'done'
  }
  if (roomStatus === ROOM_STATUS.WAITING) {
    state[0] = 'done' // lobby purpose (gathering people) is ongoing but started
  }

  return (
    <nav aria-label="Room steps" className="mt-3">
      <div className="grid grid-cols-5 gap-1">
        {STEPS.map((step, index) => {
          const Icon = step.icon
          const tabState = state[index]
          return (
            <NavLink
              key={step.path}
              to={step.path === '' ? `/room/${roomCode}` : `/room/${roomCode}/${step.path}`}
              end={step.path === ''}
              className={({ isActive }) =>
                `flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 text-center
                 ${isActive
                   ? 'bg-primary text-white'
                   : tabState === 'done'
                     ? 'bg-primary-soft/60 text-primary-dark hover:bg-primary-soft'
                     : 'text-ink-secondary hover:bg-page'}`}
            >
              <Icon aria-hidden="true" className="size-4" />
              <span className="text-[11px] font-medium leading-tight">{step.label}</span>
            </NavLink>
          )
        })}
      </div>
    </nav>
  )
}

export default RoomTabs
