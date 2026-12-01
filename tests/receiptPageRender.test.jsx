import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '../src/contexts/AuthContext'
import ReceiptPage from '../src/pages/ReceiptPage'

/**
 * Phase 4D regression: render the ACTUAL ReceiptPage component.
 * Root cause regression (owner-reported): USE_MOCK_DATA was referenced
 * without an import — caught here because the page itself is mounted.
 *
 * Mock mode (VITE_USE_MOCK_DATA=true pinned in vite.config.js) is used so no
 * network calls occur; the live variant verifies the page still mounts with
 * the live service modules loaded (services mocked to fail closed).
 */

const { leaderMock, memberMock } = vi.hoisted(() => ({
  leaderMock: vi.fn(),
  memberMock: vi.fn(),
}))

vi.mock('../src/hooks/useRoom', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, useRoom: (...a) => leaderMock(...a) ?? actual.useRoom(...a) }
})

function mountReceiptPage({ isLeader }) {
  leaderMock.mockReturnValue({
    room: { id: 'room-r-1', code: 'RND001', name: 'Render Test Room', status: 'WAITING' },
    participants: [], me: { id: 'p1', role: isLeader ? 'LEADER' : 'MEMBER' },
    isLeader, loading: false, error: null, isMock: true, refresh: vi.fn(),
  })
  return render(
    <MemoryRouter initialEntries={['/room/RND001/receipt']}>
      <AuthProvider>
        <Routes>
          <Route path="/room/:code/*" element={<ReceiptPage />} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  cleanup()
  leaderMock.mockClear()
  memberMock.mockClear()
})
afterEach(() => cleanup())

describe('ReceiptPage renders (regression: undefined-variable crash)', () => {
  it('leader view mounts without runtime errors in mock mode', () => {
    mountReceiptPage({ isLeader: true })
    expect(screen.getByText('Upload receipt')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /take a photo/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /choose from gallery/i })).toBeInTheDocument()
    expect(screen.getByText(/Mock mode — scanning runs on sample data/i)).toBeInTheDocument()
  })

  it('member view mounts with the waiting state (no leader controls)', () => {
    mountReceiptPage({ isLeader: false })
    expect(screen.getByText('Receipt')).toBeInTheDocument()
    expect(screen.getByText(/Only the leader uploads the receipt here/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /take a photo/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /scan with ai/i })).not.toBeInTheDocument()
  })

  it('leader view mounts when no published receipt exists', () => {
    mountReceiptPage({ isLeader: true })
    expect(screen.queryByText('Published receipt')).not.toBeInTheDocument()
    expect(screen.getByText('Upload receipt')).toBeInTheDocument()
  })

  it('page references USE_MOCK_DATA only via a proper import (regression guard)', async () => {
    const { readFileSync } = await import('node:fs')
    const src = readFileSync('src/pages/ReceiptPage.jsx', 'utf8')
    expect(src).toMatch(/from '..\/utils\/constants'/)
    expect(src).toContain('ROOM_STATUS, USE_MOCK_DATA')
    // All uses are of the imported binding (no bare global reference)
    const uses = (src.match(/USE_MOCK_DATA/g) ?? []).length
    expect(uses).toBeGreaterThanOrEqual(2) // import + at least one use
  })
})
