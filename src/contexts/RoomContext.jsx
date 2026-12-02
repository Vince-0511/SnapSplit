import { createContext, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import { getParticipants, getMyParticipant } from '../services/roomService'
import { USE_MOCK_DATA } from '../utils/constants'
import { sampleParticipants, sampleRoom } from '../mocks/sampleRoom'
import { supabase } from '../lib/supabase'

/**
 * RoomContext — live room state for /room/:code pages (Phase 3C).
 *
 * In mock mode: sample data (existing behaviour preserved).
 * In live mode: resolves the room by URL code through the participant's
 * perspective — join recovery happens via join_room semantics, but here we
 * LOAD by id after matching the code against rooms the user can see (RLS
 * only exposes rooms they belong to).
 *
 * Polling (§9): every 4 s while the tab is visible, one in-flight request at
 * a time, monotonically ordered responses (stale responses discarded),
 * stops on unmount, manual refresh supported.
 */

const RoomContext = createContext(null)

/** Normalize a URL room code to the database alphabet. */
function normalizeCode(code) {
  return (code ?? '').trim().toUpperCase()
}

export function RoomProvider({ children }) {
  const { code } = useParams()
  const { user, loading: authLoading } = useAuth()

  // Mock mode resolves synchronously from sample data; live starts loading.
  const mockRoom = USE_MOCK_DATA && normalizeCode(code) === sampleRoom.code
  const [room, setRoom] = useState(mockRoom ? sampleRoom : null)
  const [participants, setParticipants] = useState(
    mockRoom ? sampleParticipants : [],
  )
  const [me, setMe] = useState(mockRoom ? sampleParticipants[0] : null)
  const [loading, setLoading] = useState(!USE_MOCK_DATA)
  const [error, setError] = useState(null)
  const refreshSeq = useRef(0)
  const inFlight = useRef(false)

  const load = useCallback(async () => {
    if (USE_MOCK_DATA) return // static sample data, nothing to refresh

    const seq = ++refreshSeq.current
    if (inFlight.current) return
    inFlight.current = true
    try {
      if (!user) {
        // No session yet: nothing to load — the lobby shows the join prompt.
        setRoom(null)
        setParticipants([])
        setMe(null)
        setError(null)
        return
      }
      // RLS: only rooms the user belongs to are visible; find by code.
      const { data: roomRow, error: roomErr } = await supabase
        .from('rooms')
        .select('id, code, name, status, leader_id, financial_revision')
        .eq('code', normalizeCode(code))
        .maybeSingle()
      if (roomErr) throw roomErr

      if (!roomRow) {
        // Unknown code OR not a member (RLS hides it) — same response.
        setRoom(null)
        setParticipants([])
        setMe(null)
        return
      }

      const [roomData, participantRows, myRow] = await Promise.all([
        Promise.resolve(roomRow),
        getParticipants(roomRow.id),
        getMyParticipant(roomRow.id),
      ])

      // Discard stale responses (a newer refresh already landed).
      if (seq !== refreshSeq.current) return
      setRoom(roomData)
      setParticipants(participantRows)
      setMe(myRow)
      setError(null)
    } catch (err) {
      if (seq === refreshSeq.current) setError(err.message)
    } finally {
      inFlight.current = false
      if (seq === refreshSeq.current) setLoading(false)
    }
  }, [code, user])

  // Initial load + reload when identity changes (live mode only).
  // Deferred a tick so the effect body itself never sets state synchronously.
  useEffect(() => {
    if (!USE_MOCK_DATA && !authLoading) {
      const t = setTimeout(load, 0)
      return () => clearTimeout(t)
    }
    return undefined
  }, [authLoading, load])

  // §9: poll every 4 s while visible; pause when hidden; stop on unmount.
  useEffect(() => {
    if (USE_MOCK_DATA) return undefined
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') load()
    }, 4000)
    return () => clearInterval(interval)
  }, [load])

  const isLeader = me?.role === 'LEADER' || room?.leader_id === me?.id
  const value = useMemo(
    () => ({
      code: normalizeCode(code),
      room,
      participants,
      me,
      isLeader,
      loading,
      error,
      isMock: USE_MOCK_DATA,
      refresh: load,
    }),
    [code, room, participants, me, isLeader, loading, error, load],
  )

  return <RoomContext.Provider value={value}>{children}</RoomContext.Provider>
}

export { RoomContext }
