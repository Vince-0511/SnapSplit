/**
 * StatusBadge — coloured pill for room/payment statuses.
 *
 * Usage:
 *   <StatusBadge tone="success" label="Verified" />
 *   <StatusBadge tone="info" label="Selecting items" />
 */

const toneClasses = {
  success: 'bg-green-100 text-success',
  warning: 'bg-amber-100 text-warning',
  error: 'bg-red-100 text-error',
  info: 'bg-primary-soft text-primary-dark',
  neutral: 'bg-page text-ink-secondary',
}

function StatusBadge({ tone = 'neutral', label, size = 'md' }) {
  const sizeClass = size === 'sm' ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs'
  return (
    <span className={`inline-flex items-center rounded-full font-semibold ${sizeClass} ${toneClasses[tone]}`}>
      {label}
    </span>
  )
}

export default StatusBadge
