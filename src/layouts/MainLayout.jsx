import { Outlet, Link } from 'react-router-dom'
import { ReceiptText } from 'lucide-react'
import MockModeBanner from '../components/common/MockModeBanner'

/**
 * MainLayout — shell for public pages (landing, create, join).
 * Simple header with branding, page content, clean footer.
 */
function MainLayout() {
  return (
    <div className="flex min-h-screen flex-col">
      <MockModeBanner />
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex w-full max-w-3xl items-center gap-2 px-4 py-3">
          <Link to="/" className="flex items-center gap-2 font-bold text-primary">
            <ReceiptText aria-hidden="true" className="size-5" />
            SnapSplit
          </Link>
        </div>
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-6">
        <Outlet />
      </main>
      <footer className="border-t border-line px-4 py-4 text-center text-sm text-ink-secondary">
        Snap it. Split it. Settle it. · Built for ILMUcode: Jom Bina Hackathon 2026
      </footer>
    </div>
  )
}

export default MainLayout
