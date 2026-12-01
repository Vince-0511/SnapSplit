import { createContext, useMemo } from 'react'
import { useParams } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import { PARTICIPANT_ROLE } from '../utils/constants'
import { sampleParticipants, sampleRoom } from '../mocks/sampleRoom'

/**
 * RoomContext — provides the current room, participants and "who am I"
 * helpers to all room pages. Mock data for now; live Supabase loading
 * arrives in Phase 3. The useRoom hook lives in src/hooks/useRoom.js.
 */

export const RoomContext = createContext(null)

export function RoomProvider({ children }) {
  const { code } = useParams()
  const { user } = useAuth()

  // Phase 3 will load the real room + participants via roomService.
  const value = useMemo(() => {
    const room = code.toUpperCase() === sampleRoom.code ? sampleRoom : null
    const participants = room ? sampleParticipants : []
    // Placeholder identity: pretend the local dev user is the leader.
    const me = user && room ? { ...sampleParticipants[0], authUserId: user.id } : null
    const isLeader = me?.role === PARTICIPANT_ROLE.LEADER

    return { code, room, participants, me, isLeader, isMock: true }
  }, [code, user])

  return <RoomContext.Provider value={value}>{children}</RoomContext.Provider>
}
