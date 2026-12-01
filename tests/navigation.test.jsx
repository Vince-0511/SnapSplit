import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { AuthProvider } from '../src/contexts/AuthContext'
import App from '../src/App'

/**
 * Navigation smoke tests: visitors can move through the public pages,
 * and the landing page shows the primary actions.
 * Room pages render with the mock room code (ABC234).
 * All routes now render inside AuthProvider (pages use useAuth).
 */
function renderAppAt(initialPath) {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </MemoryRouter>,
  )
}

describe('public pages', () => {
  it('landing page shows tagline and primary actions', () => {
    renderAppAt('/')
    expect(screen.getByText('Snap it. Split it. Settle it.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /create room/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /join room/i })).toBeInTheDocument()
  })

  it('create page validates empty inputs', async () => {
    const user = userEvent.setup()
    renderAppAt('/create')
    await user.click(screen.getByRole('button', { name: /create room/i }))
    expect(screen.getByText('Please enter a room name.')).toBeInTheDocument()
    expect(screen.getByText('Please enter your nickname.')).toBeInTheDocument()
  })

  it('join page shows validation error for a bad room code', async () => {
    const user = userEvent.setup()
    renderAppAt('/join')
    await user.type(screen.getByLabelText('Room code'), 'AB')
    await user.type(screen.getByLabelText('Your nickname'), 'Sam')
    await user.click(screen.getByRole('button', { name: /join room/i }))
    expect(screen.getByText('Room codes are 6 letters or digits.')).toBeInTheDocument()
  })
})

describe('room pages (mock data)', () => {
  it('room lobby shows mock participants and mock mode banner', () => {
    renderAppAt('/room/ABC234')
    expect(screen.getByText(/Mock mode/i)).toBeInTheDocument()
    expect(screen.getByText('Nadia')).toBeInTheDocument()
    expect(screen.getByText('Wei Jian')).toBeInTheDocument()
  })

  it('unknown room code redirects to the join page', () => {
    renderAppAt('/room/ZZZZZZ')
    expect(screen.getByRole('heading', { name: /join a room/i })).toBeInTheDocument()
  })
})
