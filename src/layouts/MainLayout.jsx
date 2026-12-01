import { Outlet } from 'react-router-dom'

/**
 * MainLayout — shared shell for all public pages.
 * Room pages will use a separate RoomLayout (Phase 2).
 */
function MainLayout() {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="px-4 py-3">
        <span className="font-bold text-primary">SnapSplit</span>
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 px-4">
        {/* Outlet renders the matched page route. */}
        <Outlet />
      </main>
      <footer className="px-4 py-3 text-center text-sm text-ink-secondary">
        Snap it. Split it. Settle it.
      </footer>
    </div>
  )
}

export default MainLayout
