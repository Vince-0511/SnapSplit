import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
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
const getPubMock = vi.fn()
const getPubItemsMock = vi.fn()
vi.mock('../src/services/receiptService', () => ({
  uploadReceiptImage: vi.fn(), publishReceipt: vi.fn(),
  getPublishedReceipt: (...a) => getPubMock(...a),
  getPublishedReceiptItems: (...a) => getPubItemsMock(...a),
}))

// MEMBER view: isLeader false
vi.mock('../src/hooks/useRoom', () => ({
  useRoom: () => ({
    room: { id: 'room-m-1', code: 'MEM001', name: 'Member Room', status: 'SELECTING' },
    participants: [], me: { id: 'p2', role: 'MEMBER' },
    isLeader: false, loading: false, error: null, isMock: false, refresh: vi.fn(),
  }),
}))

describe('Phase 5A: member receipt visibility (live mode)', () => {
  it('member sees the published receipt automatically (poll)', async () => {
    // Service mock returns the NORMALIZED model (real service normalizes
    // snake_case rows internally — verified in publishService.test.js).
    getPubMock.mockResolvedValue({
      receiptId: 'r-m1', roomId: 'room-m-1', merchantName: 'Mamak Corner',
      imagePath: null, currency: 'MYR', status: 'published',
      subtotalSen: 4600, taxSen: 276, serviceChargeSen: 460,
      discountSen: 500, roundingAdjustmentSen: -1, totalSen: 4835,
      items: [{ id: 'it-1', name: 'Meal', quantity: 1, unitPriceSen: 4600, lineTotalSen: 4600 }],
    })
    getPubItemsMock.mockResolvedValue([
      { id: 'it-1', name: 'Meal', quantity: 1, unitPriceSen: 4600, lineTotalSen: 4600 },
    ])
    render(
      <MemoryRouter initialEntries={['/room/MEM001/receipt']}>
        <AuthProvider>
          <Routes>
            <Route path="/room/:code/*" element={<ReceiptPage />} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    )
    // Waiting state first, then the published view appears via the poll
    await waitFor(() => {
      expect(screen.getByText('Published receipt')).toBeInTheDocument()
    }, { timeout: 3000 })
    expect(screen.getByText('Mamak Corner')).toBeInTheDocument()
    expect(screen.getByText('RM 48.35')).toBeInTheDocument()
    // No leader controls for members
    expect(screen.queryByRole('button', { name: /publish/i })).not.toBeInTheDocument()
  })

  it('member sees the waiting state before publication', async () => {
    getPubMock.mockResolvedValue(null)
    render(
      <MemoryRouter initialEntries={['/room/MEM001/receipt']}>
        <AuthProvider>
          <Routes>
            <Route path="/room/:code/*" element={<ReceiptPage />} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    )
    await waitFor(() => {
      expect(screen.getByText(/Only the leader uploads the receipt here/i)).toBeInTheDocument()
    }, { timeout: 3000 })
    expect(screen.queryByText('Published receipt')).not.toBeInTheDocument()
  })
})
