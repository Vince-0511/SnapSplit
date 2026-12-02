import { Outlet, Navigate } from 'react-router-dom'
import { Copy, Check, ReceiptText, RefreshCw } from 'lucide-react'
import { useState, useEffect } from 'react'
import { useParams } from 'react-router-dom'
import { useRoom } from '../hooks/useRoom'
import { ROOM_STATUS_LABELS } from '../utils/constants'
import StatusBadge from '../components/common/StatusBadge'
import MockModeBanner from '../components/common/MockModeBanner'
import LoadingSpinner from '../components/common/LoadingSpinner'
import Card from '../components/common/Card'
import RoomTabs from '../components/room/RoomTabs'
import { supabase } from '../lib/supabase'
import { USE_MOCK_DATA } from '../utils/constants'

/**
 * RoomLayout — shell for pages inside a room (/room/:code/...).
 * Live mode: shows loading and membership states; unknown code or missing
 * membership routes the visitor to the join page WITHOUT exposing any room
 * information. Mock mode keeps the banner + demo behaviour.
 *
 * Phase 7B: step navigation moved into RoomTabs (fits 320px, done/upcoming
 * visual states derived from room status); singular/plural participant
 * wording; invite chip enlarged for easy mobile sharing.
 */
function RoomLayout() {
  const { code } = useParams()
  const { room, participants, loading, error, refresh } = useRoom()
  const [copied, setCopied] = useState(false)
  const [receiptPublished, setReceiptPublished] = useState(false)

  // Receipt availability drives the RoomTabs "done" states. A lightweight
  // read that re-runs when the room identity or status changes.
  useEffect(() => {
    let cancelled = false
    async function checkReceipt() {
      if (USE_MOCK_DATA || !room?.id) return
      try {
        const { data } = await supabase
          .from('receipts')
          .select('id')
          .eq('room_id', room.id)
          .eq('status', 'published')
          .maybeSingle()
        if (!cancelled) setReceiptPublished(Boolean(data?.id))
      } catch {
        // Non-critical chrome; leave the previous value.
      }
    }
    checkReceipt()
    return () => { cancelled = true }
  }, [room?.id, room?.status])

  if (loading) {
    return (
      <div className="flex min-h-screen flex-col">
        <MockModeBanner />
        <LoadingSpinner label="Loading room…" className="flex-1" />
      </div>
    )
  }

  // Unknown code or no membership: never reveal whether the room exists.
  if (!room) {
    return <Navigate to={`/join?code=${code}`} replace />
  }

  async function copyInviteLink() {
    const link = `${window.location.origin}/join?code=${room.code}`
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard unavailable — fail quietly (manual copy still possible).
    }
  }

  const participantCount = participants.length

  return (
    <div className="flex min-h-screen flex-col">
      <MockModeBanner />
      <header className="border-b border-line bg-surface">
        <div className="mx-auto w-full max-w-3xl px-4 py-3">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h1 className="truncate font-bold text-ink">{room.name}</h1>
              <p className="flex items-center gap-1.5 text-sm text-ink-secondary">
                <ReceiptText aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
                <span className="truncate">
                  Room <span className="font-mono font-semibold text-ink">{room.code}</span>
                </span>
                <button type="button" onClick={copyInviteLink}
                  aria-label="Copy invitation link"
                  className="inline-flex min-h-8 items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-primary hover:bg-primary-soft">
                  {copied ? <Check aria-hidden="true" className="size-3.5" /> : <Copy aria-hidden="true" className="size-3.5" />}
                  {copied ? 'Copied' : 'Invite'}
                </button>
              </p>
            </div>
            <div className="flex flex-col items-end gap-1">
              <StatusBadge tone="info" label={ROOM_STATUS_LABELS[room.status] ?? room.status} />
              <span className="text-xs text-ink-secondary">
                {participantCount} {participantCount === 1 ? 'participant' : 'participants'}
              </span>
            </div>
          </div>
          <RoomTabs roomCode={room.code} roomStatus={room.status} receiptPublished={receiptPublished} />
        </div>
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-6">
        {error && (
          <Card className="mb-4 border border-error/30 bg-red-50">
            <p role="alert" className="flex items-center justify-between gap-3 text-sm text-error">
              {error}
              <button type="button" onClick={refresh}
                className="inline-flex items-center gap-1 font-medium text-primary">
                <RefreshCw aria-hidden="true" className="size-3.5" /> Retry
              </button>
            </p>
          </Card>
        )}
        <Outlet />
      </main>
    </div>
  )
}

export default RoomLayout
