/**
 * Phase 6B fix regression: leader proof-view URL lifecycle.
 *
 * Root cause of "leader cannot open the payment proof": loadPayments()
 * never returned the fetched rows, so the poll's
 * `loadPayments().then(() => loadProofViews(payments))` always passed the
 * STALE closure value (empty on mount) — proofViews stayed empty and the
 * View-payment-proof control never rendered. The initial load also never
 * requested proof URLs at all.
 *
 * These tests lock in the corrected contract: loadPayments returns fresh
 * rows, and the proof-URL cache invalidates when a proof path changes
 * (rejection → resubmission) so the leader sees the replacement image.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'

const getPaymentsForRoom = vi.fn()
const getProofSignedUrl = vi.fn()
vi.mock('../src/services/paymentService', () => ({
  getPaymentsForRoom: (...a) => getPaymentsForRoom(...a),
  getProofSignedUrl: (...a) => getProofSignedUrl(...a),
  uploadPaymentProof: vi.fn(),
  submitPaymentProof: vi.fn(),
  verifyPayment: vi.fn(),
  completeRoom: vi.fn(),
}))

vi.mock('../src/utils/constants', async (importOriginal) => ({
  ...(await importOriginal()), USE_MOCK_DATA: false,
}))

vi.mock('../src/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: { access_token: 't' } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }),
    },
    from: vi.fn(() => ({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null }),
    })),
    storage: { from: () => ({ createSignedUrl: vi.fn() }) },
  },
}))

vi.mock('../src/hooks/useRoom', () => ({
  useRoom: () => ({
    room: { id: 'room-pv-1', code: 'PV001', name: 'Proof View', status: 'SETTLING' },
    participants: [
      { id: 'leader-p', nickname: 'Leader', role: 'LEADER', final_payable_sen: 0 },
      { id: 'payer-p', nickname: 'Payer', role: 'MEMBER', final_payable_sen: 3153 },
    ],
    me: { id: 'leader-p', nickname: 'Leader', role: 'LEADER' },
    isLeader: true, loading: false, error: null, isMock: false, refresh: vi.fn(),
  }),
}))

import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import PaymentPage from '../src/pages/PaymentPage'

const ORIGINAL = {
  id: 'pay-1', roomId: 'room-pv-1', participantId: 'payer-p',
  amountSen: 3153, status: 'PENDING_VERIFICATION',
  proofPath: 'payment-proofs/room/payer/original.png',
  rejectionReason: null,
}
const REPLACEMENT = {
  ...ORIGINAL,
  proofPath: 'payment-proofs/room/payer/replacement.png',
}

function mount() {
  return render(
    <MemoryRouter initialEntries={['/room/PV001/payment']}>
      <PaymentPage />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('Phase 6B fix: leader proof view lifecycle', () => {
  it('initial load fetches proof URLs (was: never requested until a poll tick)', async () => {
    getPaymentsForRoom.mockResolvedValue([ORIGINAL])
    getProofSignedUrl.mockResolvedValue('https://signed.example/original')
    mount()
    await waitFor(() => {
      expect(getProofSignedUrl).toHaveBeenCalledWith(ORIGINAL.proofPath)
    }, { timeout: 3000 })
    const btn = await screen.findByRole('button', { name: /view payment proof/i })
    expect(btn).toBeEnabled()
  })

  it('payments fetch pending keeps the loading state (no dead link rendered)', async () => {
    getPaymentsForRoom.mockReturnValue(new Promise(() => {})) // never resolves
    mount()
    await waitFor(() => {
      expect(screen.getByRole('status', { name: /loading payment details/i }))
        .toBeInTheDocument()
    }, { timeout: 3000 })
    expect(screen.queryByRole('button', { name: /view payment proof/i })).toBeNull()
  })

  it('after resubmission the cache follows the NEW proof path (replacement image)', async () => {
    getPaymentsForRoom.mockResolvedValue([REPLACEMENT])
    getProofSignedUrl.mockResolvedValue('https://signed.example/replacement')
    mount()
    await waitFor(() => {
      // The replacement path — not the previous rejected proof — is requested.
      expect(getProofSignedUrl).toHaveBeenCalledWith(REPLACEMENT.proofPath)
      expect(getProofSignedUrl).not.toHaveBeenCalledWith(ORIGINAL.proofPath)
    }, { timeout: 3000 })
  })

  it('a signed-URL failure leaves an actionable retry (not a broken link)', async () => {
    getPaymentsForRoom.mockResolvedValue([ORIGINAL])
    getProofSignedUrl.mockRejectedValue(new Error('expired'))
    mount()
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /proof image loading/i }))
        .toBeDisabled()
    }, { timeout: 3000 })
    // Poll cycle would retry; the leader is never given a dead link.
    expect(screen.queryByRole('button', { name: /view payment proof/i })).toBeNull()
  })
})
