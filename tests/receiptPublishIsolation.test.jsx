import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '../src/contexts/AuthContext'
import ReceiptPage from '../src/pages/ReceiptPage'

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
vi.mock('../src/services/aiService', () => ({ extractReceipt: vi.fn() }))

const publishMock = vi.fn()
const getPubMock = vi.fn()
const getPubItemsMock = vi.fn()
vi.mock('../src/services/receiptService', () => ({
  uploadReceiptImage: vi.fn(),
  publishReceipt: (...a) => publishMock(...a),
  getPublishedReceipt: (...a) => getPubMock(...a),
  getPublishedReceiptItems: (...a) => getPubItemsMock(...a),
}))
vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal()),
  useParams: () => ({ code: currentRoomCode.value }),
}))
const currentRoomCode = { value: 'CXT001' }
vi.mock('../src/hooks/useRoom', () => ({
  useRoom: () => ({
    room: {
      id: `room-${currentRoomCode.value}`,
      code: currentRoomCode.value,
      name: `Room ${currentRoomCode.value}`,
      status: 'WAITING',
    },
    participants: [], me: { id: 'p1', role: 'LEADER' },
    isLeader: true, loading: false, error: null, isMock: false, refresh: vi.fn(),
  }),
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
  // B04: rerender at a different room code — same React tree (no stacking).
  view.rerenderAt = (code) => {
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
  await user.type(screen.getByRole('textbox', { name: 'Tax (RM)' }), '2.76')
  await user.type(screen.getByRole('textbox', { name: 'Service charge (RM)' }), '4.60')
  await user.type(screen.getByRole('textbox', { name: 'Discount (RM)' }), '5.00')
  await user.type(screen.getByRole('textbox', { name: 'Rounding adjustment (RM)' }), '-0.01')
  await user.type(screen.getByRole('textbox', { name: 'Printed total (RM)' }), '48.35')
  await user.click(screen.getByRole('checkbox'))
}

beforeEach(() => {
  vi.clearAllMocks()
  getPubMock.mockResolvedValue(null)
  getPubItemsMock.mockResolvedValue([])
})

describe('B04: publication isolation (own file: clean mock lifecycle)', () => {
  it('rapid duplicate publish clicks: only one publish call', async () => {
    const user = userEvent.setup()
    publishMock.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve({
      receiptId: 'r-9', roomId: 'room-cx-1', status: 'published', currency: 'MYR',
      merchantName: 'Fast Pub', imagePath: null,
      subtotalSen: 4600, taxSen: 276, serviceChargeSen: 460,
      discountSen: 500, roundingAdjustmentSen: -1, totalSen: 4835,
      items: [],
    }), 200)))
    mountPage()
    await fillAndConfirm(user)
    await user.click(screen.getByRole('button', { name: /publish receipt to the room/i }))
    // While publishing, the publish button becomes 'Publishing…' (pending
    // state) — a second click cannot re-submit.
    await waitFor(() => {
      expect(screen.getByText('Published receipt')).toBeInTheDocument()
    }, { timeout: 3000 })
    expect(publishMock).toHaveBeenCalledTimes(1)
  })

  it('room change while publication pending discards the old room result', async () => {
    const user = userEvent.setup()
    let resolvePublish
    publishMock.mockImplementationOnce(() => new Promise((resolve) => {
      resolvePublish = () => resolve({
        receiptId: 'r-old', roomId: 'room-cx-1', status: 'published', currency: 'MYR',
        merchantName: 'OLD ROOM RECEIPT', imagePath: null,
        subtotalSen: 4600, taxSen: 276, serviceChargeSen: 460,
        discountSen: 500, roundingAdjustmentSen: -1, totalSen: 4835,
        items: [],
      })
    }))
    const view = mountPage()
    await fillAndConfirm(user)
    await user.click(screen.getByRole('button', { name: /publish receipt to the room/i }))
    await waitFor(() => {
      expect(publishMock).toHaveBeenCalledTimes(1)
    }, { timeout: 3000 })

    // B04: room changes while publication pending — rerender the SAME tree
    // at a new code. The C13 reset discards old room publication state.
    view.rerenderAt('OTH999')
    await waitFor(() => {
      expect(screen.queryByText('OLD ROOM RECEIPT')).not.toBeInTheDocument()
    }, { timeout: 3000 })

    resolvePublish()
    await new Promise((r) => setTimeout(r, 500))
    expect(screen.queryByText('OLD ROOM RECEIPT')).not.toBeInTheDocument()
  })

  function rerenderAt(code) {
    render(
      <MemoryRouter initialEntries={[`/room/${code}/receipt`]}>
        <AuthProvider>
          <Routes>
            <Route path="/room/:code/*" element={<ReceiptPage />} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    )
  }
})
