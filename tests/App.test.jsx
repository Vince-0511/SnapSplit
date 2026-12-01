import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import App from '../src/App'

// Smoke test: the app renders its landing page without crashing.
describe('App', () => {
  it('renders the SnapSplit landing page', () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <App />
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { level: 1, name: /snapsplit/i })).toBeInTheDocument()
  })
})
