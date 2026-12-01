/**
 * Button — the standard button used everywhere.
 *
 * Variants: "primary" (green, main actions), "secondary" (white with
 * border), "ghost" (text only), "danger" (destructive actions).
 * Sizes: "md" (default) and "lg" (full-width page actions on mobile).
 *
 * Usage:
 *   <Button onClick={join}>Join Room</Button>
 *   <Button variant="secondary" loading={submitting}>Save</Button>
 */

const variantClasses = {
  primary: 'bg-primary text-white hover:bg-primary-dark focus-visible:outline-primary',
  secondary: 'bg-surface text-ink border border-line hover:bg-page focus-visible:outline-primary',
  ghost: 'bg-transparent text-primary hover:bg-primary-soft focus-visible:outline-primary',
  danger: 'bg-error text-white hover:bg-red-700 focus-visible:outline-error',
}

const sizeClasses = {
  md: 'px-4 py-2 text-sm',
  lg: 'px-5 py-3 text-base w-full',
}

function Button({
  variant = 'primary',
  size = 'md',
  type = 'button',
  loading = false,
  disabled = false,
  className = '',
  children,
  ...rest
}) {
  const isDisabled = disabled || loading
  return (
    <button
      type={type}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      className={`inline-flex items-center justify-center gap-2 rounded-xl font-medium
        transition-colors min-h-11 focus-visible:outline-2 focus-visible:outline-offset-2
        disabled:cursor-not-allowed disabled:opacity-50
        ${variantClasses[variant]} ${sizeClasses[size]} ${className}`}
      {...rest}
    >
      {loading && (
        <span
          aria-hidden="true"
          className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
        />
      )}
      {children}
    </button>
  )
}

export default Button
