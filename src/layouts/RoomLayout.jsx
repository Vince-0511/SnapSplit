import { Outlet, NavLink, Navigate } from 'react-router-dom'
import { Copy, Check, ReceiptText } from 'lucide-react'
import { useState } from 'react'
import { useRoom } from '../hooks/useRoom'
import { ROOM_STATUS, ROOM_STATUS_LABELS } from '../utils/constants'
import StatusBadge from '../components/common/StatusBadge'
import MockModeBanner from '../components/common/MockModeBanner'

/**
 * RoomLayout — shell for pages inside a room (/room/:code/...).
 * Shows room name, code (with copy), status badge and step navigation.
 * The steps listed match the room workflow: lobby → receipt → split → payment → summary.
 */

const ROOM_STEPS = [
  { path: '', label: 'Lobby', statuses: [ROOM_STATUS.WAITING] },
  { path: 'receipt', label: 'Receipt', statuses: [ROOM_STATUS.WAITING, ROOM_STATUS.SELECTING] },
  { path: 'split', label: 'Split', statuses: [ROOM_STATUS.SELECTING, ROOM_STATUS.LOCKED] },
  { path: 'payment', label: 'Payment', statuses: [ROOM_STATUS.LOCKED, ROOM_STATUS.SETTLING] },
  { path: 'summary', label: 'Summary', statuses: [ROOM_STATUS.SETTLING, ROOM_STATUS.COMPLETED] },
]

function RoomLayout() {
  const { room, participants, isLeader, isMock } = useRoom()
  const [copied, setCopied] = useState(false)

  if (!room) {
    // Unknown room code: send visitors back to the join page.
    return <Navigate to="/join" replace />
  }

  async function copyInviteLink() {
    const link = `${window.location.origin}/join?code=${room.code}`
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard can be unavailable (e.g. insecure context) — fail quietly.
    }
  }

  return (
    <div className="flex min-h-screen flex-col">
      <MockModeBanner />
      <header className="border-b border-line bg-surface">
        <div className="mx-auto w-full max-w-3xl px-4 py-3">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h1 className="truncate font-bold text-ink">{room.name}</h1>
              <p className="flex items-center gap-1.5 text-sm text-ink-secondary">
                <ReceiptText aria-hidden="true" className="size-3.5 text-primary" />
                Room <span className="font-mono font-semibold text-ink">{room.code}</span>
                <button type="button" onClick={copyInviteLink}
                  aria-label="Copy invitation link"
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-primary hover:bg-primary-soft">
                  {copied ? <Check aria-hidden="true" className="size-3.5" /> : <Copy aria-hidden="true" className="size-3.5" />}
                  {copied ? 'Copied' : 'Invite'}
                </button>
              </p>
            </div>
            <div className="flex flex-col items-end gap-1">
              <StatusBadge tone="info" label={ROOM_STATUS_LABELS[room.status]} />
              {(isLeader || isMock) && (
                <span className="text-xs text-ink-secondary">
                  {participants.length} participants
                </span>
              )}
            </div>
          </div>
          {/* Step navigation — horizontal tabs, scrollable on tiny screens */}
          <nav aria-label="Room steps" className="-mx-1 mt-3 flex gap-1 overflow-x-auto pb-1">
            {ROOM_STEPS.map((step) => (
              <NavLink key={step.path} to={step.path === '' ? `/room/${room.code}` : `/room/${room.code}/${step.path}`}
                end={step.path === ''}
                className={({ isActive }) =>
                  `whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-medium min-h-9 inline-flex items-center
                   ${isActive ? 'bg-primary text-white' : 'text-ink-secondary hover:bg-page'}`}>
                {step.label}
              </NavLink>
            ))}
          </nav>
        </div>
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-6">
        <Outlet />
      </main>
    </div>
  )
}

export default RoomLayout
