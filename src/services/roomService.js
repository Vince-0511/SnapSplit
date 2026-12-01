/**
 * roomService.js — everything about creating, joining and reading rooms.
 *
 * HOW THE MOCK/LIVE SPLIT WORKS:
 * - `USE_MOCK_DATA` comes from VITE_USE_MOCK_DATA (.env.local).
 * - When mock mode is on, functions return sample data (with small delays
 *   so loading states are visible).
 * - When mock mode is OFF, functions call the live Supabase backend.
 *   Parts that are not built yet throw a clear error — they NEVER
 *   silently fall back to mock data.
 */

import { USE_MOCK_DATA } from '../utils/constants'
import { sampleParticipants, sampleRoom } from '../mocks/sampleRoom'

const NOT_LIVE = 'roomService: live Supabase is not connected yet (Phase 3).'

function delay(ms = 300) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Create a room. Returns { room, leader }. */
export async function createRoom({ roomName, nickname }) {
  if (USE_MOCK_DATA) {
    await delay()
    return { room: { ...sampleRoom, name: roomName, code: 'MOCK01' }, leader: { ...sampleParticipants[0], nickname } }
  }
  throw new Error(NOT_LIVE)
}

/** Join an existing room with a nickname. Returns { participant, room }. */
export async function joinRoom({ roomCode, nickname }) {
  if (USE_MOCK_DATA) {
    await delay()
    if (roomCode.toUpperCase() !== sampleRoom.code) {
      throw new Error('Room not found. Check the 6-character code.')
    }
    return { participant: { ...sampleParticipants[1], id: 'participant-new', nickname }, room: sampleRoom }
  }
  throw new Error(NOT_LIVE)
}

/** Get a room by its invitation code. */
export async function getRoomByCode(roomCode) {
  if (USE_MOCK_DATA) {
    await delay()
    if (roomCode.toUpperCase() !== sampleRoom.code) {
      throw new Error('Room not found. Check the 6-character code.')
    }
    return sampleRoom
  }
  throw new Error(NOT_LIVE)
}

/** List participants in a room. */
export async function getParticipants(_roomId) {
  if (USE_MOCK_DATA) {
    await delay()
    return sampleParticipants
  }
  throw new Error(NOT_LIVE)
}
