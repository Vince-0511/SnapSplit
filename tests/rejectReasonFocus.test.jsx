/**
 * Phase 6B fix regression: rejection-reason input focus retention.
 *
 * Root cause: Modal's open-effect depended on [isOpen, onClose]. Inline
 * arrow onClose props get a new identity on every parent render — including
 * every keystroke of the controlled reason textarea — so the effect re-ran
 * and dialogRef.focus() stole focus from the textbox after one character.
 *
 * Fix: Modal keeps onClose in a ref and the effect depends only on [isOpen].
 * These tests assert continuous typing keeps focus and the full value, and
 * that the value survives background polling re-renders.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'

const getPaymentsForRoom = vi.fn()
const getProofSignedUrl = vi.fn()
const verifyPayment = vi.fn()
vi.mock('../src/services/paymentService', () => ({
  getPaymentsForRoom: (...a) => getPaymentsForRoom(...a),
  getProofSignedUrl: (...a) => getProofSignedUrl(...a),
  uploadPaymentProof: vi.fn(),
  submitPaymentProof: vi.fn(),
  verifyPayment: (...a) => verifyPayment(...a),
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
    room: { id: 'room-fr-1', code: 'FR001', name: 'Focus', status: 'SETTLING' },
    participants: [
      { id: 'leader-p', nickname: 'Leader', role: 'LEADER', final_payable_sen: 0, final_share_sen: 631 },
      { id: 'payer-p', nickname: 'Payer', role: 'MEMBER', final_payable_sen: 3153 },
    ],
    me: { id: 'leader-p', nickname: 'Leader', role: 'LEADER' },
    isLeader: true, loading: false, error: null, isMock: false, refresh: vi.fn(),
  }),
}))

import PaymentPage from '../src/pages/PaymentPage'

const PENDING = [{
  id: 'pay-1', roomId: 'room-fr-1', participantId: 'payer-p',
  amountSen: 3153, status: 'PENDING_VERIFICATION',
  proofPath: 'payment-proofs/room/payer/proof.png', rejectionReason: null,
}]

beforeEach(() => {
  vi.clearAllMocks()
  getPaymentsForRoom.mockResolvedValue(PENDING)
  getProofSignedUrl.mockResolvedValue('https://signed.example/proof')
})

function mountLeader() {
  return render(
    <MemoryRouter initialEntries={['/room/FR001/payment']}>
      <PaymentPage />
    </MemoryRouter>,
  )
}

describe('Phase 6B fix: rejection reason focus retention', () => {
  it('typing a full reason continuously never loses focus (Modal effect no longer re-runs per keystroke)', async () => {
    const user = userEvent.setup()
    mountLeader()
    const rejectBtn = await screen.findByRole('button', { name: /^reject$/i })
    await user.click(rejectBtn)
    const textbox = screen.getByLabelText(/reason \(required\)/i)

    // Type the owner's test sentence without re-clicking the textbox.
    await user.type(textbox, 'Please upload a clearer payment receipt.')
    expect(textbox).toHaveFocus()
    expect(textbox).toHaveValue('Please upload a clearer payment receipt.')
    // Confirm button enabled once a non-empty reason exists.
    expect(screen.getByRole('button', { name: /reject payment/i })).toBeEnabled()
  })

  it('backspace, spaces and pasted text work mid-typing; cursor state is preserved', async () => {
    const user = userEvent.setup()
    mountLeader()
    await user.click(await screen.findByRole('button', { name: /^reject$/i }))
    const textbox = screen.getByLabelText(/reason \(required\)/i)

    await user.type(textbox, 'Wrong amount AB')
    // Simulate paste of a multi-word reason replacing a selection.
    textbox.setSelectionRange(13, 15)
    await user.paste('C')
    expect(textbox).toHaveValue('Wrong amount C')
    expect(textbox).toHaveFocus()
    // Backspace + spaces still fine ('C' removed, then ' 12.00' appended).
    await user.type(textbox, '{backspace} 12.00')
    expect(textbox).toHaveValue('Wrong amount  12.00')
    expect(textbox).toHaveFocus()
  })

  it('the rejection reason survives background polling re-renders', { timeout: 25_000 }, async () => {
    const user = userEvent.setup()
    mountLeader()
    await user.click(await screen.findByRole('button', { name: /^reject$/i }))
    const textbox = screen.getByLabelText(/reason \(required\)/i)
    await user.type(textbox, 'Unclear screenshot')

    // Keep the dialog open >10s while polling re-renders with CHANGED data
    // (simulating fresh payment rows arriving mid-typing). Real timers let
    // the component's 5s poll fire naturally.
    const before = Date.now()
    while (Date.now() - before < 11_000) {
      // wait until the dialog has been open >10s across at least one poll
      await new Promise((r) => setTimeout(r, 250))
    }
    getPaymentsForRoom.mockResolvedValue([{
      ...PENDING[0],
      submittedAt: '2026-12-02T10:00:00Z', // any changed field
    }])
    await new Promise((r) => setTimeout(r, 6_000))

    const after = screen.getByLabelText(/reason \(required\)/i)
    expect(after).toHaveValue('Unclear screenshot')
    expect(verifyPayment).not.toHaveBeenCalled()
  })

  it('reject button stays disabled with an empty/whitespace reason', { timeout: 15_000 }, async () => {
    const user = userEvent.setup()
    mountLeader()
    await user.click(await screen.findByRole('button', { name: /^reject$/i }))
    const textbox = screen.getByLabelText(/reason \(required\)/i)
    await user.type(textbox, '   ')
    expect(screen.getByRole('button', { name: /reject payment/i })).toBeDisabled()
  })
})
