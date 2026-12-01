/**
 * LoadingSpinner — full-area loading indicator with an accessible label.
 *
 * Usage:
 *   <LoadingSpinner label="Loading receipt" />
 */

function LoadingSpinner({ label = 'Loading…', className = '' }) {
  return (
    <div role="status" aria-label={label}
      className={`flex flex-col items-center justify-center gap-3 py-10 ${className}`}>
      <span aria-hidden="true"
        className="size-8 animate-spin rounded-full border-4 border-primary-soft border-t-primary" />
      <span className="text-sm text-ink-secondary">{label}</span>
    </div>
  )
}

export default LoadingSpinner
