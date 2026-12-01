/**
 * constants.js — shared values used across the app.
 * Keeping these in one place avoids magic strings scattered in components.
 */

/** Room lifecycle states (matches the planned database design). */
export const ROOM_STATUS = {
  WAITING: 'WAITING',
  SELECTING: 'SELECTING',
  LOCKED: 'LOCKED',
  SETTLING: 'SETTLING',
  COMPLETED: 'COMPLETED',
}

/** Human-friendly labels for each room status. */
export const ROOM_STATUS_LABELS = {
  WAITING: 'Waiting for receipt',
  SELECTING: 'Selecting items',
  LOCKED: 'Bill locked',
  SETTLING: 'Settling payments',
  COMPLETED: 'Completed',
}

/** Payment lifecycle statuses (matches the planned database design). */
export const PAYMENT_STATUS = {
  UNPAID: 'UNPAID',
  PENDING_VERIFICATION: 'PENDING_VERIFICATION',
  VERIFIED: 'VERIFIED',
  REJECTED: 'REJECTED',
}

/** Human-friendly labels for payment statuses. */
export const PAYMENT_STATUS_LABELS = {
  UNPAID: 'Unpaid',
  PENDING_VERIFICATION: 'Pending verification',
  VERIFIED: 'Verified',
  REJECTED: 'Rejected',
}

/** Participant roles. */
export const PARTICIPANT_ROLE = {
  LEADER: 'LEADER',
  MEMBER: 'MEMBER',
}

/** Image upload limits for receipt scanning (Phase 4). */
export const IMAGE_RULES = {
  allowedTypes: ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'],
  maxFileSizeMB: 10,
}

/** Whether mock mode is enabled — read once from environment variables. */
export const USE_MOCK_DATA = import.meta.env.VITE_USE_MOCK_DATA === 'true'
