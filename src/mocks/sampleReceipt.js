/**
 * sampleReceipt.js — mock receipt data for Prototype v0.1.
 * MOCK DATA: never used when VITE_USE_MOCK_DATA is false.
 * All amounts are integer sen (RM 1.00 = 100 sen).
 * This receipt mirrors the worked example in the project spec.
 */

/** A published receipt with realistic Malaysian restaurant items. */
export const sampleReceipt = {
  id: 'receipt-mock-001',
  roomId: 'room-mock-001',
  merchantName: 'Warung Nasi Kukus Corner',
  currency: 'MYR',
  status: 'published',
  subtotalSen: 9400,
  taxSen: 0,
  serviceChargeSen: 940,
  discountSen: 0,
  roundingAdjustmentSen: 0,
  totalSen: 10340,
}

export const sampleReceiptItems = [
  { id: 'item-mock-1', receiptId: 'receipt-mock-001', name: 'Chicken Chop', quantity: 1, unitPriceSen: 1800, lineTotalSen: 1800 },
  { id: 'item-mock-2', receiptId: 'receipt-mock-001', name: 'Carbonara', quantity: 1, unitPriceSen: 2200, lineTotalSen: 2200 },
  { id: 'item-mock-3', receiptId: 'receipt-mock-001', name: 'Nasi Lemak Ayam', quantity: 1, unitPriceSen: 1200, lineTotalSen: 1200 },
  { id: 'item-mock-4', receiptId: 'receipt-mock-001', name: 'Nasi Goreng Kampung', quantity: 1, unitPriceSen: 1400, lineTotalSen: 1400 },
  { id: 'item-mock-5', receiptId: 'receipt-mock-001', name: 'Shared Fries', quantity: 1, unitPriceSen: 1200, lineTotalSen: 1200 },
  { id: 'item-mock-6', receiptId: 'receipt-mock-001', name: 'Teh O Ais (x4)', quantity: 4, unitPriceSen: 400, lineTotalSen: 1600 },
]

/**
 * Example allocations showing individual and shared ownership.
 * `allocatedQuantity` = whole items taken by this participant.
 * `shareWeight`/`shareWeightTotal` = exact fraction of a shared item
 * (e.g. 1 of 3 → exactly one third, no decimal rounding involved).
 */
export const sampleAllocations = [
  { receiptItemId: 'item-mock-1', participantId: 'participant-mock-1', allocatedQuantity: 1, shareWeight: 0, shareWeightTotal: 0 },
  { receiptItemId: 'item-mock-2', participantId: 'participant-mock-2', allocatedQuantity: 1, shareWeight: 0, shareWeightTotal: 0 },
  { receiptItemId: 'item-mock-3', participantId: 'participant-mock-3', allocatedQuantity: 1, shareWeight: 0, shareWeightTotal: 0 },
  { receiptItemId: 'item-mock-4', participantId: 'participant-mock-4', allocatedQuantity: 1, shareWeight: 0, shareWeightTotal: 0 },
  { receiptItemId: 'item-mock-5', participantId: 'participant-mock-1', allocatedQuantity: 0, shareWeight: 1, shareWeightTotal: 4 },
  { receiptItemId: 'item-mock-5', participantId: 'participant-mock-2', allocatedQuantity: 0, shareWeight: 1, shareWeightTotal: 4 },
  { receiptItemId: 'item-mock-5', participantId: 'participant-mock-3', allocatedQuantity: 0, shareWeight: 1, shareWeightTotal: 4 },
  { receiptItemId: 'item-mock-5', participantId: 'participant-mock-4', allocatedQuantity: 0, shareWeight: 1, shareWeightTotal: 4 },
  { receiptItemId: 'item-mock-6', participantId: 'participant-mock-2', allocatedQuantity: 2, shareWeight: 0, shareWeightTotal: 0 },
  { receiptItemId: 'item-mock-6', participantId: 'participant-mock-4', allocatedQuantity: 2, shareWeight: 0, shareWeightTotal: 0 },
]

/** Mock payments matching the participants above (settling stage). */
export const samplePayments = [
  { id: 'payment-mock-1', participantId: 'participant-mock-2', amountSen: 3190, status: 'PENDING_VERIFICATION', rejectionReason: null },
  { id: 'payment-mock-2', participantId: 'participant-mock-3', amountSen: 2090, status: 'VERIFIED', rejectionReason: null },
  { id: 'payment-mock-3', participantId: 'participant-mock-4', amountSen: 2310, status: 'UNPAID', rejectionReason: null },
]
