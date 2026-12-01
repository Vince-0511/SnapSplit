/**
 * validation.js — small input validation helpers.
 * Each helper returns an error message string, or null when the input is valid.
 * This pattern keeps form code simple: `const error = validateNickname(value)`.
 */

export function validateNickname(value) {
  const trimmed = (value ?? '').trim()
  if (!trimmed) return 'Please enter your nickname.'
  if (trimmed.length > 20) return 'Nickname must be 20 characters or fewer.'
  return null
}

export function validateRoomName(value) {
  const trimmed = (value ?? '').trim()
  if (!trimmed) return 'Please enter a room name.'
  if (trimmed.length > 40) return 'Room name must be 40 characters or fewer.'
  return null
}

export function validateRoomCode(value) {
  const trimmed = (value ?? '').trim().toUpperCase()
  if (!trimmed) return 'Please enter the room code.'
  if (!/^[A-Z0-9]{6}$/.test(trimmed)) return 'Room codes are 6 letters or digits.'
  return null
}
