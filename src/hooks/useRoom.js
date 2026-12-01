import { useContext } from 'react'
import { RoomContext } from '../contexts/RoomContext'

/**
 * Hook: const { room, participants, me, isLeader, loading, error, refresh }
 * = useRoom() — live room state for /room/:code pages (mock mode supported).
 */
export function useRoom() {
  return useContext(RoomContext)
}
