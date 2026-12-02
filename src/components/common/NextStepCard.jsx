import Button from './Button'

/**
 * NextStepCard — role-aware "what to do next" guidance card.
 *
 * Every waiting state explains: what has happened, what must happen next,
 * who is responsible, and where the user can navigate (optional action).
 *
 * Usage:
 *   <NextStepCard
 *     title="Waiting for the receipt"
 *     description="The leader uploads the bill photo."
 *     actionLabel="Back to Lobby"     // optional
 *     onAction={() => navigate(...)}  // optional
 *   />
 */
function NextStepCard({ title = 'Next step', description, actionLabel, onAction, children }) {
  return (
    <div className="rounded-2xl border border-primary/20 bg-primary-soft/40 p-4">
      <p className="text-sm font-semibold text-primary-dark">{title}</p>
      {description && (
        <p className="mt-1 text-sm text-ink-secondary">{description}</p>
      )}
      {children}
      {actionLabel && onAction && (
        <Button variant="secondary" size="md" className="mt-3" onClick={onAction}>
          {actionLabel}
        </Button>
      )}
    </div>
  )
}

export default NextStepCard
