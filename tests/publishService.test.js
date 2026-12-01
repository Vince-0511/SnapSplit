// @vitest-environment node
import { describe, expect, it, vi, beforeEach } from 'vitest'

/**
 * R08: service-level tests with the mocked Supabase boundary — the REAL
 * receiptService code runs (normalization, validation, room identity) against
 * controlled RPC/read responses.
 */
const rpcCall = vi.fn()
const fromQuery = vi.fn()
vi.mock('../src/lib/supabase', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: { access_token: 'tok' } } }) },
    rpc: (...a) => rpcCall(...a),
    from: (...a) => fromQuery(...a),
  },
}))
vi.mock('../src/utils/constants', async (importOriginal) => ({
  ...(await importOriginal()), USE_MOCK_DATA: false,
}))

const { publishReceipt, getPublishedReceipt, getPublishedReceiptItems } =
  await import('../src/services/receiptService')

const ROOM = 'room-8-8'

const validReadback = {
  receiptId: 'r-db-1', roomId: ROOM, merchantName: 'Persisted', imagePath: null,
  currency: 'MYR', status: 'published',
  subtotalSen: 4600, taxSen: 276, serviceChargeSen: 460,
  discountSen: 500, roundingAdjustmentSen: -1, totalSen: 4835,
  items: [{ id: 'db-item-1', name: 'Meal', quantity: 1, unitPriceSen: 4600, lineTotalSen: 4600 }],
}

beforeEach(() => { vi.clearAllMocks() })

describe('R08: publishReceipt (real service, mocked boundary)', () => {
  it('normalizes the RPC readback and validates room identity', async () => {
    rpcCall.mockResolvedValue({ data: validReadback, error: null })
    const result = await publishReceipt(ROOM, { merchantName: null, currency: 'MYR' })
    expect(rpcCall).toHaveBeenCalledWith('publish_receipt', {
      p_room_id: ROOM,
      p_receipt: expect.objectContaining({ currency: 'MYR' }),
    })
    expect(result.receiptId).toBe('r-db-1')
    expect(result.roomId).toBe(ROOM)
    expect(result.items[0].id).toBe('db-item-1') // stable persisted id
    expect(result.roundingAdjustmentSen).toBe(-1)
  })

  it('rejects a readback for a different room (identity mismatch)', async () => {
    rpcCall.mockResolvedValue({
      data: { ...validReadback, roomId: 'other-room' }, error: null,
    })
    await expect(publishReceipt(ROOM, { currency: 'MYR' }))
      .rejects.toThrow(/unexpected result/)
  })

  it('rejects malformed readback shapes (missing items/ids)', async () => {
    rpcCall.mockResolvedValue({
      data: { receiptId: 'r-1', roomId: ROOM, status: 'published', currency: 'MYR' },
      error: null,
    }) // no items array → invalid
    await expect(publishReceipt(ROOM, { currency: 'MYR' }))
      .rejects.toThrow(/unexpected result/)
  })

  it('surfaces server errors with actionable messages', async () => {
    rpcCall.mockResolvedValue({
      data: null,
      error: { message: 'A receipt has already been published for this room' },
    })
    await expect(publishReceipt(ROOM, { currency: 'MYR' }))
      .rejects.toThrow(/already been published/)
  })
})

describe('R08: getPublishedReceipt (real service, mocked boundary)', () => {
  it('normalizes a snake_case database row into the canonical model', async () => {
    fromQuery.mockImplementation((table) => {
      expect(table).toBe('receipts')
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({ maybeSingle: async () => ({
              data: {
                id: 'r-db-9', room_id: ROOM, merchant_name: 'Snake',
                image_path: null, currency: 'MYR', status: 'published',
                subtotal_sen: 1000, tax_sen: 0, service_charge_sen: 0,
                discount_sen: 0, rounding_adjustment_sen: 0, total_sen: 1000,
              },
            }) }),
          }),
        }),
      }
    })
    const result = await getPublishedReceipt(ROOM)
    expect(result.receiptId).toBe('r-db-9') // normalized from id
    expect(result.roomId).toBe(ROOM) // normalized from room_id
    expect(result.merchantName).toBe('Snake')
    expect(result.totalSen).toBe(1000)
  })

  it('returns null when no published receipt exists', async () => {
    fromQuery.mockImplementation(() => ({
      select: () => ({
        eq: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: null }) }),
        }),
      }),
    }))
    expect(await getPublishedReceipt(ROOM)).toBeNull()
  })
})

describe('R08: getPublishedReceiptItems (real service, mocked boundary)', () => {
  it('normalizes item rows with stable persisted ids', async () => {
    fromQuery.mockImplementation(() => ({
      select: () => ({
        eq: () => ({
          order: async () => ({
            data: [
              { id: 'it-1', name: 'A', quantity: 1, unit_price_sen: 100, line_total_sen: 100 },
              { id: 'it-2', name: 'B', quantity: 2, unit_price_sen: 200, line_total_sen: 400 },
            ],
          }),
        }),
      }),
    }))
    const items = await getPublishedReceiptItems('r-db-9')
    expect(items).toHaveLength(2)
    expect(items[0].id).toBe('it-1')
    expect(items[1].unitPriceSen).toBe(200)
  })
})
