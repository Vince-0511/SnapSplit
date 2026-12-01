/**
 * sampleRoom.js — mock room and participant data for Prototype v0.1.
 * MOCK DATA: never used when VITE_USE_MOCK_DATA is false.
 */

import { PARTICIPANT_ROLE, ROOM_STATUS } from '../utils/constants'

/** A realistic room, as it looks while participants select items. */
export const sampleRoom = {
  id: 'room-mock-001',
  code: 'ABC234',
  name: 'Friday Dinner @ Nasi Kukus Corner',
  status: ROOM_STATUS.SELECTING,
  leaderId: 'participant-mock-1',
  createdAt: '2026-12-04T19:30:00.000Z',
}

/** Participants in the sample room. The leader is "Nadia" (she paid). */
export const sampleParticipants = [
  { id: 'participant-mock-1', roomId: 'room-mock-001', nickname: 'Nadia', role: PARTICIPANT_ROLE.LEADER, confirmed: false },
  { id: 'participant-mock-2', roomId: 'room-mock-001', nickname: 'Wei Jian', role: PARTICIPANT_ROLE.MEMBER, confirmed: true },
  { id: 'participant-mock-3', roomId: 'room-mock-001', nickname: 'Farah', role: PARTICIPANT_ROLE.MEMBER, confirmed: false },
  { id: 'participant-mock-4', roomId: 'room-mock-001', nickname: 'Sam', role: PARTICIPANT_ROLE.MEMBER, confirmed: false },
]
