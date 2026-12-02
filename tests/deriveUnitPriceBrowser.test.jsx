// @vitest-environment jsdom
/**
 * Phase 9A.5 fix: browser-level component integration tests for unit-price
 * derivation — REAL hook + editor mounted together, verifying the ACTUAL
 * RENDERED input values (not hook state). Reproduces all four owner examples
 * in one receipt with normal typing and field blurring.
 */
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { useRef } from 'react'
import userEvent from '@testing-library/user-event'
import { useReceiptDraft } from '../src/hooks/useReceiptDraft'
import ReceiptEditor from '../src/components/receipt/ReceiptEditor'

vi.mock('../src/utils/constants', async (importOriginal) => ({
  ...(await importOriginal()), USE_MOCK_DATA: false,
}))

/** Editor wired to the real hook — the same composition ReceiptPage uses.
 *  Starts manual entry on mount (ReceiptPage's "Start manual entry" handoff). */
function EditorHarness() {
  const store = useReceiptDraft('room-bv-1')
  const startedRef = useRef(null)
  if (startedRef.current == null) {
    startedRef.current = true
    store.startManualEntry()
  }
  return (
    <ReceiptEditor
      draft={store.draft}
      validation={store.validation}
      confirmed={store.confirmed}
      previewUrl={null}
      onMerchant={store.updateMerchant}
      onAmount={store.updateFinancialField}
      onRestoreSubtotalAuto={store.restoreSubtotalAuto}
      onAddItem={store.addItem}
      onRemoveItem={store.removeItem}
      onItem={store.updateItem}
      onConfirm={store.confirm}
      onPublish={vi.fn()}
      publishing={false}
    />
  )
}

const unit = (name) => screen.getByRole('textbox', { name: `Unit price for ${name}` })
const line = (name) => screen.getByRole('textbox', { name: `Line total for ${name}` })
const qty = (name) => screen.getByRole('textbox', { name: `Quantity for ${name}` })

describe('Phase 9A.5 fix: rendered unit price derivation (real hook + editor)', () => {
  it('reproduces all four owner examples in one receipt: typing, blur, derived values render, non-divisible guidance', async () => {
    const user = userEvent.setup()
    render(<EditorHarness />)

    // Item 1 — qty 2, line 6.00, unit left empty → derived 3.00.
    await user.type(screen.getByRole('textbox', { name: 'Item name' }), 'Teh Ais')
    await user.type(qty('Teh Ais'), '2')
    await user.type(line('Teh Ais'), '6.00')
    expect(unit('Teh Ais')).toHaveValue('3.00')
    expect(screen.getByText('derived')).toBeInTheDocument()

    // Items 2–4 added via Add item; each new row's fields are the LAST
    // matching inputs (earlier rows keep their own values — no state mixing).
    const addNamedItem = async (name, q, lineText) => {
      await user.click(screen.getByRole('button', { name: /add item/i }))
      const nameField = screen.getAllByRole('textbox', { name: 'Item name' }).at(-1)
      await user.type(nameField, name)
      await user.type(qty(name), q)
      await user.type(line(name), lineText)
    }
    await addNamedItem('Nasi Lemak', '1', '12.00')
    expect(unit('Nasi Lemak')).toHaveValue('12.00')
    await addNamedItem('Roti', '2', '17.00')
    expect(unit('Roti')).toHaveValue('8.50')
    // Item 4 — qty 3, line 10.00 → non-divisible: unit stays empty with
    // actionable guidance (replacing the generic "Unit price is required").
    await addNamedItem('Shared Plate', '3', '10.00')
    expect(unit('Shared Plate')).toHaveValue('')
    expect(screen.getByText(/doesn't divide evenly by 3/)).toBeInTheDocument()
    expect(screen.queryByText('Unit price is required.')).not.toBeInTheDocument()

    // Three derived badges (one per derivable item).
    expect(screen.getAllByText('derived')).toHaveLength(3)

    // Line totals (authoritative) untouched: 6.00 / 12.00 / 17.00 / 10.00.
    expect(line('Teh Ais')).toHaveValue('6.00')
    expect(line('Nasi Lemak')).toHaveValue('12.00')
    expect(line('Roti')).toHaveValue('17.00')
    expect(line('Shared Plate')).toHaveValue('10.00')
  })

  it('blurring the line field (not just typing) keeps the derived unit value visible', async () => {
    const user = userEvent.setup()
    render(<EditorHarness />)
    await user.type(screen.getByRole('textbox', { name: 'Item name' }), 'Kopi')
    await user.type(qty('Kopi'), '2')
    await user.type(line('Kopi'), '8.00')
    // Focus the unit field, then blur by tabbing away — value stays visible.
    await user.click(unit('Kopi'))
    expect(unit('Kopi')).toHaveValue('4.00') // 800 / 2
    await user.tab()
    expect(unit('Kopi')).toHaveValue('4.00')
  })

  it('typing into a derived unit input replaces the value and clears the derived badge', async () => {
    const user = userEvent.setup()
    render(<EditorHarness />)
    await user.type(screen.getByRole('textbox', { name: 'Item name' }), 'Kopi')
    await user.type(qty('Kopi'), '2')
    await user.type(line('Kopi'), '6.00')
    expect(unit('Kopi')).toHaveValue('3.00')
    expect(screen.getByText('derived')).toBeInTheDocument()

    // Focus (select-all), type 2.50 → replaces, badge cleared, line preserved.
    await user.click(unit('Kopi'))
    await user.keyboard('2.50')
    expect(unit('Kopi')).toHaveValue('2.50')
    expect(screen.queryByText('derived')).not.toBeInTheDocument()
    // Authoritative line total preserved.
    expect(line('Kopi')).toHaveValue('6.00')
  })

  it('editing quantity after derivation keeps the unit and recalculates the line (no loop)', async () => {
    const user = userEvent.setup()
    render(<EditorHarness />)
    await user.type(screen.getByRole('textbox', { name: 'Item name' }), 'Kopi')
    await user.type(qty('Kopi'), '2')
    await user.type(line('Kopi'), '6.00')
    expect(unit('Kopi')).toHaveValue('3.00')
    // Restore to auto (override safeguard first: changing qty in override
    // mode would keep the authoritative 6.00 line), then Qty → 3: unit
    // preserved, line recalculates 3 × 300 = 900.
    await user.click(screen.getByRole('button', { name: 'Return line total to automatic calculation' }))
    await user.clear(qty('Kopi'))
    await user.type(qty('Kopi'), '3')
    expect(unit('Kopi')).toHaveValue('3.00')
    expect(line('Kopi')).toHaveValue('9.00')
  })

  it('placeholder is example text and never a real value; rows stay independent', async () => {
    const user = userEvent.setup()
    render(<EditorHarness />)
    await user.type(screen.getByRole('textbox', { name: 'Item name' }), 'Teh Ais')
    await user.type(qty('Teh Ais'), '2')
    await user.type(line('Teh Ais'), '6.00')
    // Derived field still carries the example placeholder (value is separate).
    expect(unit('Teh Ais').getAttribute('placeholder')).toBe('e.g. 3.00')
    expect(unit('Teh Ais')).toHaveValue('3.00')

    // A second item with NO line total yet: unit empty, placeholder shows.
    await user.click(screen.getByRole('button', { name: /add item/i }))
    const secondName = screen.getAllByRole('textbox', { name: 'Item name' }).at(-1)
    await user.type(secondName, 'Second')
    const secondUnit = unit('Second')
    expect(secondUnit).toHaveValue('')
    expect(secondUnit.getAttribute('placeholder')).toBe('e.g. 3.00')
    // First item's derived value unaffected (no state mixing across rows).
    expect(unit('Teh Ais')).toHaveValue('3.00')
  })
})
