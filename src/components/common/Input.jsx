/**
 * Input — labelled text input with error message and hint support.
 * Always pass `label` — the label is linked to the field for accessibility.
 *
 * Usage:
 *   <Input label="Nickname" value={name} onChange={setName} error={errors.name}
 *          hint="Shown to other people in the room." />
 */

function Input({ label, error, hint, id, className = '', ...rest }) {
  // Fall back to the label text so the label/input stay linked.
  const inputId = id ?? `input-${(label ?? '').replace(/\s+/g, '-').toLowerCase()}`
  const errorId = `${inputId}-error`
  const hintId = `${inputId}-hint`
  return (
    <div className={className}>
      <label htmlFor={inputId} className="mb-1.5 block text-sm font-medium text-ink">
        {label}
      </label>
      <input
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : hint ? hintId : undefined}
        className={`w-full rounded-xl border bg-surface px-3.5 py-2.5 text-base text-ink
          placeholder:text-ink-secondary/60 min-h-11
          focus:outline-2 focus:outline-offset-1 focus:outline-primary
          ${error ? 'border-error' : 'border-line'}`}
        {...rest}
      />
      {hint && !error && (
        <p id={hintId} className="mt-1 text-sm text-ink-secondary">{hint}</p>
      )}
      {error && (
        <p id={errorId} role="alert" className="mt-1 text-sm text-error">{error}</p>
      )}
    </div>
  )
}

export default Input
