import { useContext } from 'react'
import { RoomContext } from '../contexts/RoomContext'

/** Hook: const { room, participants, me, isLeader } = useRoom() */
export function useRoom() {
  return useContext(RoomContext)
}
