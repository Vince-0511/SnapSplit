/**
 * EmptyState — friendly placeholder when a list is empty or a step
 * has not happened yet. Pass an icon name from lucide-react.
 *
 * Usage:
 *   <EmptyState icon={ReceiptText} title="No receipt yet"
 *               description="The leader will upload the receipt soon." />
 */

function EmptyState({ icon: Icon, title, description, action }) {
  return (
    <div className="flex flex-col items-center gap-2 py-10 text-center">
      {Icon && (
        <Icon aria-hidden="true" className="size-10 text-ink-secondary/50" />
      )}
      <h3 className="font-semibold text-ink">{title}</h3>
      {description && (
        <p className="max-w-xs text-sm text-ink-secondary">{description}</p>
      )}
      {action}
    </div>
  )
}

export default EmptyState
