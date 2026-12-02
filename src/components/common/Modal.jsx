/**
 * Modal — simple accessible confirmation/dialog overlay.
 * Accessibility: closes on Escape and backdrop click, moves focus to
 * the dialog when it opens, and restores focus to the trigger on close.
 *
 * Usage:
 *   <Modal isOpen={open} onClose={() => setOpen(false)} title="Lock bill?">
 *     <p>This cannot be undone.</p>
 *   </Modal>
 */

import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import Button from './Button'

function Modal({ isOpen, onClose, title, children }) {
  const dialogRef = useRef(null)
  // The element that had focus before the modal opened (usually the trigger button).
  const previouslyFocused = useRef(null)
  // Latest onClose in a ref so the open-effect below does not depend on it:
  // inline arrow onClose props get a new identity every parent render (e.g.
  // on every keystroke in a controlled input inside the dialog), which would
  // re-run the effect and yank focus out of the input mid-typing.
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  })

  useEffect(() => {
    if (!isOpen) return undefined
    previouslyFocused.current = document.activeElement
    // Move focus into the dialog so keyboard users aren't stranded behind it.
    dialogRef.current?.focus()
    function handleKeyDown(event) {
      if (event.key === 'Escape') onCloseRef.current()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      // Give focus back to the trigger when the modal closes.
      previouslyFocused.current?.focus?.()
    }
  }, [isOpen])

  if (!isOpen) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center"
      onClick={() => onCloseRef.current()}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="w-full max-w-md rounded-2xl bg-surface p-5 shadow-lg outline-none"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-3 flex items-start justify-between gap-4">
          <h2 className="text-lg font-semibold">{title}</h2>
          <Button variant="ghost" onClick={() => onCloseRef.current()} aria-label="Close dialog" className="!px-2">
            <X className="size-5" />
          </Button>
        </div>
        {children}
      </div>
    </div>
  )
}

export default Modal
