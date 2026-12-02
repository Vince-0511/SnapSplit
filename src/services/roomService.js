/**
 * roomService.js — everything about creating, joining and reading rooms.
 *
 * Mock mode: sample data with small delays (never used when mock is off).
 * Live mode: real Supabase RPCs — the validated signatures from Phase 3B:
 *   create_room(p_room_name text, p_nickname text)
 *     → { out_room_id, out_code, out_name, out_status }[]
 *   join_room(p_room_code text, p_nickname text)
 *     → { out_participant_id, out_room_id, out_room_code, out_room_name,
 *         out_room_status, out_is_existing }[]
 * Live failures THROW — never silently replaced by mock data.
 */

import { USE_MOCK_DATA } from '../utils/constants'
import { supabase } from '../lib/supabase'
import { sampleParticipants, sampleRoom } from '../mocks/sampleRoom'

function delay(ms = 300) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Friendly messages for the raw database errors users may hit. */
function friendlyError(operation, err) {
  const raw = err?.message ?? String(err)
  if (/Authentication required|not configured/i.test(raw)) {
    return 'Could not sign you in securely. Please try again.'
  }
  if (/Room not found/i.test(raw)) {
    return 'Room not found. Check the 6-character code.'
  }
  if (/no longer accepting/i.test(raw)) {
    return 'Room not found. Check the 6-character code.'
  }
  if (/Nickname must/i.test(raw)) return 'Nickname must be 1-20 characters.'
  if (/Room name must/i.test(raw)) return 'Room name must be 1-40 characters.'
  if (/unique room code|retry/i.test(raw)) {
    return 'The room service is busy — please try again.'
  }
  return `${operation} failed. Please try again.`
}

/** Create a room (leader). Returns { room, leader }. */
export async function createRoom({ roomName, nickname }) {
  if (USE_MOCK_DATA) {
    await delay()
    return {
      room: { ...sampleRoom, name: roomName, code: sampleRoom.code },
      leader: { ...sampleParticipants[0], nickname },
    }
  }
  try {
    const { data, error } = await supabase.rpc('create_room', {
      p_room_name: roomName,
      p_nickname: nickname,
    })
    if (error) throw error
    // create_room returns a single-row set; take the first row.
    const row = Array.isArray(data) ? data[0] : data
    const room = {
      id: row.out_room_id,
      code: row.out_code,
      name: row.out_name,
      status: row.out_status,
    }
    const leader = { id: row.out_room_id, nickname, role: 'LEADER' }

    // Stabilization fix (Phase 3C): same verify-before-navigate contract as
    // joinRoom — the leader's membership row must be readable before the UI
    // navigates, so a successful submission always implies persisted state.
    let persisted = false
    for (let attempt = 0; attempt < 5 && !persisted; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 250))
      const mine = await getMyParticipant(room.id)
      persisted = mine?.role === 'LEADER'
    }
    if (!persisted) {
      throw new Error(
        'Your room could not be confirmed — please try creating it again.',
      )
    }

    return { room, leader }
  } catch (err) {
    if (err instanceof Error && err.message.includes('could not be confirmed')) {
      throw err
    }
    throw new Error(friendlyError('Create room', err), { cause: err })
  }
}

/** Join a room with an invitation code. Returns { participant, room }. */
export async function joinRoom({ roomCode, nickname }) {
  if (USE_MOCK_DATA) {
    await delay()
    if (roomCode.toUpperCase() !== sampleRoom.code) {
      throw new Error('Room not found. Check the 6-character code.')
    }
    return {
      participant: { ...sampleParticipants[1], id: 'participant-new', nickname },
      room: sampleRoom,
    }
  }
  try {
    const { data, error } = await supabase.rpc('join_room', {
      p_room_code: roomCode,
      p_nickname: nickname,
    })
    if (error) throw error
    const row = Array.isArray(data) ? data[0] : data
    const participant = { id: row.out_participant_id, nickname, role: 'MEMBER' }
    const room = {
      id: row.out_room_id,
      code: row.out_room_code,
      name: row.out_room_name,
      status: row.out_room_status,
    }

    // Stabilization fix (Phase 3C): a first-time join is only reported as
    // successful once the membership row is actually readable through RLS.
    // One earlier first-attempt join appeared to succeed in the UI while the
    // row was not yet visible, so we verify-before-navigate here (retries
    // briefly, then fails honestly rather than landing on an empty lobby).
    if (!row.out_is_existing) {
      let persisted = false
      for (let attempt = 0; attempt < 5 && !persisted; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 250))
        const mine = await getMyParticipant(room.id)
        persisted = mine?.id === participant.id
      }
      if (!persisted) {
        throw new Error(
          'Your membership could not be confirmed — please try joining again.',
        )
      }
    }

    return { participant, room, isExisting: row.out_is_existing }
  } catch (err) {
    if (err instanceof Error && err.message.includes('could not be confirmed')) {
      throw err
    }
    throw new Error(friendlyError('Join room', err), { cause: err })
  }
}

/** Get a room by its id (members only — RLS enforces access). */
export async function getRoomById(roomId) {
  if (USE_MOCK_DATA) {
    await delay()
    return sampleRoom
  }
  try {
    const { data, error } = await supabase
      .from('rooms')
      .select('id, code, name, status, leader_id')
      .eq('id', roomId)
      .single()
    if (error) throw error
    return data
  } catch (err) {
    throw new Error(friendlyError('Load room', err), { cause: err })
  }
}

/** List participants of a room. */
export async function getParticipants(roomId) {
  if (USE_MOCK_DATA) {
    await delay()
    return sampleParticipants
  }
  try {
    const { data, error } = await supabase
      .from('participants')
      .select('id, room_id, nickname, role, confirmed, final_share_sen, final_payable_sen, joined_at')
      .eq('room_id', roomId)
      .order('joined_at')
    if (error) throw error
    return data
  } catch (err) {
    throw new Error(friendlyError('Load participants', err), { cause: err })
  }
}

/**
 * Identify the current user's participant row in a room
 * (null when the user is not a member — RLS hides other rooms' rows).
 */
export async function getMyParticipant(roomId) {
  if (USE_MOCK_DATA) {
    await delay()
    return sampleParticipants[0]
  }
  try {
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return null
    const { data, error } = await supabase
      .from('participants')
      .select('id, room_id, nickname, role, confirmed, final_share_sen, final_payable_sen')
      .eq('room_id', roomId)
      .eq('auth_user_id', user.id)
      .maybeSingle()
    if (error) throw error
    return data
  } catch (err) {
    throw new Error(friendlyError('Identify participant', err), { cause: err })
  }
}
