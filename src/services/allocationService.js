/**
 * allocationService.js — item claiming via authorized RPCs (Phase 5A).
 * All mutations go through SECURITY DEFINER RPCs (claim_item, share_item,
 * join_share, release_share) that enforce room membership, over-allocation
 * protection and room-state restrictions. Reads use RLS-protected selects.
 * Mock mode returns sample data; live failures throw — no silent fallback.
 */

import { USE_MOCK_DATA } from '../utils/constants'
import { supabase } from '../lib/supabase'
import { sampleAllocations } from '../mocks/sampleReceipt'

function delay(ms = 300) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Friendly messages for RPC errors. */
function friendly(op, err) {
  const raw = err?.message ?? String(err)
  if (/not enough units|over-allocat/i.test(raw)) {
    return 'Not enough units left on this item — someone claimed them first.'
  }
  if (/already joined|already a participant|duplicate/i.test(raw)) {
    return 'You have already claimed a share of this item.'
  }
  if (/locked/i.test(raw)) return 'The bill is locked — claims are closed.'
  if (/not a participant|membership/i.test(raw)) {
    return 'You are not a participant of this room.'
  }
  if (/only open while/i.test(raw)) {
    return 'Claiming is not open for this room yet.'
  }
  return `${op} failed. Please try again.`
}

/** Read all allocations in a room (RLS: members only). */
export async function getAllocations(roomId) {
  if (USE_MOCK_DATA) {
    await delay()
    return sampleAllocations
  }
  try {
    const { data, error } = await supabase
      .from('allocations')
      .select('id, portion_id, participant_id, share_weight, item_portions!inner(receipt_items!inner(receipts(room_id)))')
      .eq('item_portions.receipt_items.receipts.room_id', roomId)
    if (error) throw error
    return data
  } catch (err) {
    throw new Error(friendly('Load allocations', err), { cause: err })
  }
}

/** Read item portions for a room (RLS: members only). */
export async function getItemPortions(roomId) {
  if (USE_MOCK_DATA) {
    await delay()
    return []
  }
  try {
    const { data, error } = await supabase
      .from('item_portions')
      .select('id, receipt_item_id, quantity, is_shared, receipt_items!inner(receipts!inner(room_id))')
      .eq('receipt_items.receipts.room_id', roomId)
    if (error) throw error
    return data
  } catch (err) {
    throw new Error(friendly('Load portions', err), { cause: err })
  }
}

/** Scenario A: claim whole units of an item for yourself. */
export async function claimItem(roomId, receiptItemId, quantity) {
  if (USE_MOCK_DATA) {
    await delay()
    return { claimed: true }
  }
  try {
    const { error } = await supabase.rpc('claim_item', {
      p_room_id: roomId,
      p_receipt_item_id: receiptItemId,
      p_quantity: quantity,
    })
    if (error) throw error
    return { claimed: true }
  } catch (err) {
    throw new Error(friendly('Claim', err), { cause: err })
  }
}

/** Scenario B/C: create a shared portion of an item (you become the first sharer). */
export async function shareItem(roomId, receiptItemId, quantity) {
  if (USE_MOCK_DATA) {
    await delay()
    return { portionId: 'mock-portion' }
  }
  try {
    const { data, error } = await supabase.rpc('share_item', {
      p_room_id: roomId,
      p_receipt_item_id: receiptItemId,
      p_quantity: quantity,
    })
    if (error) throw error
    return { portionId: data }
  } catch (err) {
    throw new Error(friendly('Share item', err), { cause: err })
  }
}

/** Scenario C: join another participant's shared portion (explicit acceptance). */
export async function joinShare(roomId, portionId, weight = 1) {
  if (USE_MOCK_DATA) {
    await delay()
    return { joined: true }
  }
  try {
    const { error } = await supabase.rpc('join_share', {
      p_room_id: roomId,
      p_portion_id: portionId,
      p_weight: weight,
    })
    if (error) throw error
    return { joined: true }
  } catch (err) {
    throw new Error(friendly('Join share', err), { cause: err })
  }
}

/** Confirm allocations at the current financial revision (Phase 5B). */
export async function confirmAllocations(roomId, expectedRevision) {
  if (USE_MOCK_DATA) {
    await delay()
    return { confirmed: true }
  }
  try {
    const { data, error } = await supabase.rpc('confirm_allocations', {
      p_room_id: roomId,
      p_expected_revision: expectedRevision,
    })
    if (error) throw error
    return data
  } catch (err) {
    throw new Error(friendly('Confirm', err), { cause: err })
  }
}

/** Remove your own claim from a portion. */
export async function releaseShare(roomId, portionId) {
  if (USE_MOCK_DATA) {
    await delay()
    return { released: true }
  }
  try {
    const { error } = await supabase.rpc('release_share', {
      p_room_id: roomId,
      p_portion_id: portionId,
    })
    if (error) throw error
    return { released: true }
  } catch (err) {
    throw new Error(friendly('Release claim', err), { cause: err })
  }
}
