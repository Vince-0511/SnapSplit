import { Navigate, Route, Routes } from 'react-router-dom'
import MainLayout from './layouts/MainLayout'
import HomePage from './pages/HomePage'
import NotFoundPage from './pages/NotFoundPage'

/**
 * App routes for Prototype v0.1.
 * Phase 2 will add /create, /join and /room/:code/* pages.
 */
function App() {
  return (
    <Routes>
      <Route element={<MainLayout />}>
        <Route path="/" element={<HomePage />} />
        {/* Placeholder redirects so the route names exist from day one. */}
        <Route path="/create" element={<Navigate to="/" replace />} />
        <Route path="/join" element={<Navigate to="/" replace />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  )
}

export default App
