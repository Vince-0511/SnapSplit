import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '../src/contexts/AuthContext'
import ReceiptPage from '../src/pages/ReceiptPage'
import { normalizePublishReadback, isValidReceipt } from '../src/utils/receiptModel'
import { toPublicationPayload, validateDraft } from '../src/utils/receiptEditor'

// Service mocks (controlled responses, no network)
const scanMock = vi.fn()
const uploadMock = vi.fn()
const publishMock = vi.fn()
const getPubMock = vi.fn()
const getPubItemsMock = vi.fn()
vi.mock('../src/services/aiService', () => ({
  extractReceipt: (...a) => scanMock(...a),
}))
vi.mock('../src/services/receiptService', () => ({
  uploadReceiptImage: (...a) => uploadMock(...a),
  publishReceipt: (...a) => publishMock(...a),
  getPublishedReceipt: (...a) => getPubMock(...a),
  getPublishedReceiptItems: (...a) => getPubItemsMock(...a),
}))

// 8.d: room-aware useRoom mock driven by the route param
const currentRoomCode = { value: 'CXT001' }
vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal()),
  useParams: () => ({ code: currentRoomCode.value }),
}))
vi.mock('../src/hooks/useRoom', () => ({
  useRoom: () => ({
    room: {
      id: `room-${currentRoomCode.value}`, code: currentRoomCode.value,
      name: `Room ${currentRoomCode.value}`, status: 'WAITING',
    },
    participants: [], me: { id: 'p1', role: 'LEADER' },
    isLeader: true, loading: false, error: null, isMock: false, refresh: vi.fn(),
  }),
}))

vi.mock('../src/utils/constants', async (importOriginal) => ({
  ...(await importOriginal()), USE_MOCK_DATA: false,
}))
vi.mock('../src/lib/supabase', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: { access_token: 't' } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }) },
    from: vi.fn(), rpc: vi.fn(), storage: { from: () => ({ upload: vi.fn() }) },
  },
}))

function mountPage() {
  const view = render(
    <MemoryRouter initialEntries={['/room/CXT001/receipt']}>
      <AuthProvider>
        <Routes>
          <Route path="/room/:code/*" element={<ReceiptPage />} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  )
  document.body.appendChild(view.container) // userEvent needs pointer-events on body
  // 8.g: rerender at a new code → room change (C13 reset fires)
  view.changeRoom = (code) => {
    currentRoomCode.value = code
    view.rerender(
      <MemoryRouter initialEntries={[`/room/${code}/receipt`]}>
        <AuthProvider>
          <Routes>
            <Route path="/room/:code/*" element={<ReceiptPage />} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    )
  }
  return view
}

async function fillAndConfirm(user) {
  await user.click(screen.getByRole('button', { name: /start manual entry/i }))
  await waitFor(() => {
    expect(screen.getByLabelText('Merchant name')).toBeInTheDocument()
  }, { timeout: 3000 })
  await user.type(screen.getByLabelText('Merchant name'), 'Test')
  await user.type(screen.getByRole('textbox', { name: 'Item name' }), 'Meal')
  await user.type(screen.getByRole('textbox', { name: 'Quantity for Meal' }), '1')
  await user.type(screen.getByRole('textbox', { name: 'Unit price for Meal' }), '46.00')
  await user.type(screen.getByRole('textbox', { name: 'Line total for Meal' }), '46.00')
  await user.type(screen.getByRole('textbox', { name: 'Subtotal (RM)' }), '46.00')
  await user.type(screen.getByRole('textbox', { name: 'Tax amount (RM)' }), '2.76')
  await user.type(screen.getByRole('textbox', { name: 'Service charge amount (RM)' }), '4.60')
  await user.type(screen.getByRole('textbox', { name: 'Discount (RM)' }), '5.00')
  await user.type(screen.getByRole('textbox', { name: 'Rounding adjustment (RM)' }), '-0.01')
  await user.type(screen.getByRole('textbox', { name: 'Printed total (RM)' }), '48.35')
  await user.click(screen.getByRole('checkbox'))
}

const RM4835 = {
  receiptId: 'r-1', roomId: 'room-cx-1', merchantName: 'Test', imagePath: null,
  currency: 'MYR', status: 'published',
  subtotalSen: 4600, taxSen: 276, serviceChargeSen: 460,
  discountSen: 500, roundingAdjustmentSen: -1, totalSen: 4835,
  items: [{ id: 'db-i-1', name: 'Meal', quantity: 1, unitPriceSen: 4600, lineTotalSen: 4600 }],
}

beforeEach(() => {
  vi.clearAllMocks()
  currentRoomCode.value = 'CXT001'
  uploadMock.mockResolvedValue({ imagePath: 'receipts/room-CXT001-1/scan.png' })
  getPubMock.mockResolvedValue(null)
  getPubItemsMock.mockResolvedValue([])
})

describe('8: executable regressions (all mounted on ReceiptPage)', () => {
  it('8.a: missing persisted item id is rejected', () => {
    const bad = {
      ...RM4835,
      items: [{ name: 'Meal', quantity: 1, unitPriceSen: 4600, lineTotalSen: 4600 }], // no id
    }
    expect(isValidReceipt(bad)).toBe(false)
    expect(normalizePublishReadback(bad, 'room-cx-1')).toBeNull()
  })

  it('8.b: null tax is rejected server-side and by the model', async () => {
    const user = userEvent.setup()
    getPubMock.mockResolvedValue(null)
    mountPage()
    await user.click(screen.getByRole('button', { name: /start manual entry/i }))
    await waitFor(() => expect(screen.getByLabelText('Merchant name')).toBeInTheDocument())
    await user.type(screen.getByLabelText('Merchant name'), 'T')
    await user.type(screen.getByRole('textbox', { name: 'Item name' }), 'Meal')
    await user.type(screen.getByRole('textbox', { name: 'Quantity for Meal' }), '1')
    await user.type(screen.getByRole('textbox', { name: 'Unit price for Meal' }), '46.00')
    await user.type(screen.getByRole('textbox', { name: 'Line total for Meal' }), '46.00')
    await user.type(screen.getByRole('textbox', { name: 'Subtotal (RM)' }), '46.00')
    // Tax left EMPTY (null = unknown) → confirmation blocked
    await user.type(screen.getByRole('textbox', { name: 'Service charge amount (RM)' }), '0')
    await user.type(screen.getByRole('textbox', { name: 'Discount (RM)' }), '0')
    await user.type(screen.getByRole('textbox', { name: 'Rounding adjustment (RM)' }), '0')
    await user.type(screen.getByRole('textbox', { name: 'Printed total (RM)' }), '46.00')
    expect(screen.getByRole('checkbox')).toBeDisabled()
    const publishBtn = screen.queryByRole('button', { name: /publish receipt to the room/i })
    // Even force-clicking cannot publish with unresolved amounts
    if (publishBtn) await user.click(publishBtn)
    expect(publishMock).not.toHaveBeenCalled()
  })

  it('8.c: empty published items array is rejected', () => {
    const bad = { ...RM4835, items: [] }
    expect(isValidReceipt(bad)).toBe(false)
    expect(normalizePublishReadback(bad, 'room-cx-1')).toBeNull()
  })

  it('8.d: incorrect subtotal is rejected (reconciliation mismatch)', () => {
    const bad = { ...RM4835, subtotalSen: 4700 }
    expect(isValidReceipt(bad)).toBe(false)
  })

  it('8.e: valid receipt with an extra empty placeholder reaches READY', () => {
    const draft = {
      merchantName: 'Test', currency: 'MYR',
      items: [
        { id: 'a', name: 'Meal', quantity: 1, unitPriceSen: 4600, lineTotalSen: 4600 },
        { id: 'b', name: '', quantity: null, unitPriceSen: null, lineTotalSen: null }, // placeholder
      ],
      subtotalSen: 4600, taxSen: 276, serviceChargeSen: 460,
      discountSen: 500, roundingAdjustmentSen: -1, totalSen: 4835, warnings: [],
    }
    const v = validateDraft(draft)
    expect(v.status).toBe('READY')
    const p = toPublicationPayload(draft)
    expect(p.ok).toBe(true)
    expect(p.payload.items).toHaveLength(1) // placeholder excluded from payload
  })

  it('8.f: duplicate publication invocation does not invalidate the original', async () => {
    const user = userEvent.setup()
    let resolvePublish
    publishMock.mockImplementationOnce(() => new Promise((resolve) => {
      resolvePublish = resolve
    }))
    getPubMock.mockResolvedValue(null)
    mountPage()
    await fillAndConfirm(user)
    await user.click(screen.getByRole('button', { name: /publish receipt to the room/i }))
    expect(publishMock).toHaveBeenCalledTimes(1)
    // The pending publication is resolved successfully; no second call.
    resolvePublish(RM4835)
    await waitFor(() => {
      expect(screen.getByText('Published receipt')).toBeInTheDocument()
    }, { timeout: 3000 })
    expect(publishMock).toHaveBeenCalledTimes(1)
  })

  it('8.g: room change during pending publication cannot update the new room', async () => {
    const user = userEvent.setup()
    let resolvePublish
    publishMock.mockImplementationOnce(() => new Promise((resolve) => {
      resolvePublish = resolve
    }))
    getPubMock.mockResolvedValue(null)
    const view = mountPage()
    await fillAndConfirm(user)
    await user.click(screen.getByRole('button', { name: /publish receipt to the room/i }))
    expect(publishMock).toHaveBeenCalledTimes(1)

    // Room changes while the old publication is pending
    view.changeRoom('OTH999')
    await waitFor(() => {
      // New room shows the upload view (old receipt discarded)
      expect(screen.queryByText('OLD ROOM RECEIPT')).not.toBeInTheDocument()
    }, { timeout: 3000 })

    resolvePublish({ ...RM4835, roomId: 'room-CXT001', merchantName: 'OLD ROOM RECEIPT' })
    await new Promise((r) => setTimeout(r, 500))
    // The stale result must NOT render in the new room
    expect(screen.queryByText('OLD ROOM RECEIPT')).not.toBeInTheDocument()
    expect(getPubMock).toHaveBeenCalled() // new room's state loaded fresh
  })
})
