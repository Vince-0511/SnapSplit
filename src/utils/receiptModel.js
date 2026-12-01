/**
 * receiptModel.js — canonical validated receipt model (Phase 4D C09).
 * Normalizes RPC readbacks (camelCase) and database reads (snake_case) into
 * ONE shape so the same merchant/items/charges appear identically after
 * publication, leader refresh, member refresh and automatic sync.
 * Unknown/undefined monetary values never render as zero — they stay null.
 */

/** snake_case DB row → canonical model. Returns null for missing rows. */
export function normalizeReceiptRow(row) {
  if (!row || typeof row !== 'object' || !row.id) return null
  return {
    receiptId: row.id,
    roomId: row.room_id,
    merchantName: row.merchant_name ?? null,
    imagePath: row.image_path ?? null,
    currency: row.currency ?? 'MYR',
    status: row.status,
    subtotalSen: row.subtotal_sen,
    taxSen: row.tax_sen,
    serviceChargeSen: row.service_charge_sen,
    discountSen: row.discount_sen,
    roundingAdjustmentSen: row.rounding_adjustment_sen,
    totalSen: row.total_sen,
    items: [], // loaded separately via normalizeItemRows
  }
}

/** DB item rows → canonical items (stable persisted ids). */
export function normalizeItemRows(rows) {
  if (!Array.isArray(rows)) return []
  return rows
    .filter((r) => r && typeof r === 'object' && typeof r.id === 'string')
    .map((r) => ({
      id: r.id,
      name: r.name ?? '',
      quantity: r.quantity,
      unitPriceSen: r.unit_price_sen,
      lineTotalSen: r.line_total_sen,
    }))
}

/** Validate a canonical receipt model before rendering (C09). */
export function isValidReceipt(receipt) {
  if (!receipt || typeof receipt !== 'object') return false
  // 7: genuine persisted identities required.
  if (typeof receipt.receiptId !== 'string' || receipt.receiptId === '') return false
  if (typeof receipt.roomId !== 'string' || receipt.roomId === '') return false
  if (receipt.status !== 'published') return false
  if (receipt.currency !== 'MYR') return false
  if (!Array.isArray(receipt.items) || receipt.items.length === 0) return false
  // Every monetary value must be an integer — null/undefined rejected for
  // required amounts on published receipts.
  const senKeys = ['subtotalSen', 'taxSen', 'serviceChargeSen', 'discountSen',
    'totalSen']
  if (!senKeys.every((k) => Number.isInteger(receipt[k]))) return false
  if (!Number.isInteger(receipt.roundingAdjustmentSen)) return false
  // Reconciliation must hold exactly.
  const calculated = receipt.subtotalSen + receipt.taxSen + receipt.serviceChargeSen -
    receipt.discountSen + receipt.roundingAdjustmentSen
  if (calculated !== receipt.totalSen || receipt.totalSen < 0) return false
  const seenIds = new Set()
  return receipt.items.every((i) => {
    if (typeof i?.id !== 'string' || i.id === '') return false
    if (seenIds.has(i.id)) return false // duplicate item ids rejected
    seenIds.add(i.id)
    if (typeof i?.name !== 'string' || i.name === '') return false
    if (!Number.isInteger(i.quantity) || i.quantity < 1) return false
    if (!Number.isInteger(i.unitPriceSen) || i.unitPriceSen < 0) return false
    if (!Number.isInteger(i.lineTotalSen) || i.lineTotalSen < 0) return false
    return true
  })
}

/** Validate the publish_receipt RPC readback and normalize it. */
export function normalizePublishReadback(data, expectedRoomId) {
  if (!data || typeof data !== 'object') return null
  const normalized = {
    receiptId: data.receiptId,
    roomId: data.roomId,
    merchantName: data.merchantName ?? null,
    imagePath: data.imagePath ?? null,
    currency: data.currency,
    status: data.status,
    subtotalSen: data.subtotalSen,
    taxSen: data.taxSen,
    serviceChargeSen: data.serviceChargeSen,
    discountSen: data.discountSen,
    roundingAdjustmentSen: data.roundingAdjustmentSen,
    totalSen: data.totalSen,
    items: Array.isArray(data.items)
      ? data.items.map((i) => ({
          // 7: genuine persisted UUID required — no synthetic fallback.
          id: typeof i?.id === 'string' && i.id ? i.id : null,
          name: typeof i?.name === 'string' ? i.name : null,
          quantity: i?.quantity ?? null,
          unitPriceSen: i?.unitPriceSen ?? null,
          lineTotalSen: i?.lineTotalSen ?? null,
        }))
      : [],
  }
  if (!isValidReceipt(normalized)) return null
  if (expectedRoomId && normalized.roomId !== expectedRoomId) return null // room mismatch
  return normalized
}
