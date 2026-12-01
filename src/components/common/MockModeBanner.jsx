import { FlaskConical } from 'lucide-react'
import { USE_MOCK_DATA } from '../../utils/constants'

/**
 * MockModeBanner — small unobtrusive indicator shown on every page
 * when VITE_USE_MOCK_DATA=true. Rendered by both layouts.
 */
function MockModeBanner() {
  if (!USE_MOCK_DATA) return null
  return (
    <div className="flex items-center justify-center gap-1.5 bg-warning/10 py-1 text-center text-xs font-medium text-warning">
      <FlaskConical aria-hidden="true" className="size-3.5" />
      Mock mode — using sample data, not live backend
    </div>
  )
}

export default MockModeBanner
