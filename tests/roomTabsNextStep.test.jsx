/**
 * Phase 7B: RoomTabs workflow-state guidance and NextStepCard behavior.
 *
 * RoomTabs derives done/upcoming visuals ONLY from room status and receipt
 * availability — no links are disabled or aria-disabled; the existing
 * "not available yet" screens remain the tab content.
 */
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import RoomTabs from '../src/components/room/RoomTabs'
import NextStepCard from '../src/components/common/NextStepCard'

function mountTabs(roomStatus, receiptPublished = false) {
  return render(
    <MemoryRouter initialEntries={['/room/JNEA2N']}>
      <Routes>
        <Route path="/room/:code/*" element={
          <RoomTabs roomCode="JNEA2N" roomStatus={roomStatus} receiptPublished={receiptPublished} />
        } />
      </Routes>
    </MemoryRouter>,
  )
}

describe('Phase 7B: RoomTabs', () => {
  it('renders all five tabs as navigable links at any room status', () => {
    mountTabs('WAITING')
    for (const label of ['Lobby', 'Receipt', 'Split', 'Payment', 'Summary']) {
      expect(screen.getByRole('link', { name: new RegExp(label, 'i') })).toBeInTheDocument()
    }
  })

  it('never sets aria-disabled on upcoming tabs (they stay interactive)', () => {
    mountTabs('WAITING')
    for (const label of ['Split', 'Payment', 'Summary']) {
      expect(screen.getByRole('link', { name: new RegExp(label, 'i') })
        .getAttribute('aria-disabled')).toBeNull()
    }
  })

  it('marks the current route with aria-current', () => {
    mountTabs('SELECTING')
    expect(screen.getByRole('link', { name: /lobby/i })
      .getAttribute('aria-current')).toBe('page')
  })

  it('upcoming stages show muted styling; completed stages show done styling', () => {
    // WAITING: receipt/split/payment/summary are upcoming (muted), lobby active.
    const { unmount } = mountTabs('WAITING')
    expect(screen.getByRole('link', { name: /payment/i }).className).toContain('text-ink-secondary')
    unmount()
    // COMPLETED: all stages past — payment/summary show done (soft green).
    mountTabs('COMPLETED')
    expect(screen.getByRole('link', { name: /payment/i }).className).toContain('bg-primary-soft')
  })

  it('receipt published during SELECTING marks Split as reachable (done style)', () => {
    mountTabs('SELECTING', true)
    expect(screen.getByRole('link', { name: /split/i }).className).toContain('bg-primary-soft')
  })
})

describe('Phase 7B: NextStepCard', () => {
  it('renders title, description and optional action', () => {
    render(
      <NextStepCard
        title="Waiting for the receipt"
        description="The leader uploads the bill photo."
        actionLabel="Go to Receipt"
        onAction={() => {}}
      />,
    )
    expect(screen.getByText('Waiting for the receipt')).toBeInTheDocument()
    expect(screen.getByText('The leader uploads the bill photo.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Go to Receipt' })).toBeInTheDocument()
  })

  it('omits the action button when none is provided (member waiting states)', () => {
    render(
      <NextStepCard
        title="Waiting for the leader"
        description="You will be able to claim your items once the receipt is published."
      />,
    )
    expect(screen.queryByRole('button')).toBeNull()
  })
})
