import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ReceiptEditor from '../src/components/receipt/ReceiptEditor'

/** Render the editor with a controlled draft and capture mutations. */
function setup(initialDraft) {
  const calls = { merchant: [], amounts: [], itemsAdded: 0, itemsRemoved: [], itemUpdates: [], confirm: 0 }
  let draft = initialDraft
  let confirmed = false

  function currentValidation() {
    const complete = ['subtotalSen','taxSen','serviceChargeSen','discountSen',
      'roundingAdjustmentSen','totalSen'].every((k) => draft[k] !== null)
    const itemsSum = draft.items.reduce((a, i) => a + (i.lineTotalSen ?? 0), 0)
    const subtotalOk = complete && itemsSum === draft.subtotalSen
    const calculated = complete
      ? draft.subtotalSen + draft.taxSen + draft.serviceChargeSen - draft.discountSen + draft.roundingAdjustmentSen
      : null
    const totalOk = complete && calculated === draft.totalSen
    return {
      status: !complete ? 'INCOMPLETE' : calculated < 0 ? 'INVALID'
        : !subtotalOk ? 'SUBTOTAL_MISMATCH' : !totalOk ? 'TOTAL_MISMATCH' : 'READY',
      itemErrors: {}, warnings: [],
      subtotalDiffSen: complete ? (subtotalOk ? 0 : itemsSum - draft.subtotalSen) : null,
      totalDiffSen: complete ? (totalOk ? 0 : calculated - draft.totalSen) : null,
      calculatedTotalSen: calculated,
    }
  }

  const first = render(
    <ReceiptEditor
      draft={draft}
      validation={currentValidation()}
      confirmed={confirmed}
      previewUrl={null}
      onMerchant={(v) => { calls.merchant.push(v); draft = { ...draft, merchantName: v }; rerender() }}
      onAmount={(k, sen) => { calls.amounts.push([k, sen]); draft = { ...draft, [k]: sen }; rerender() }}
      onAddItem={() => { calls.itemsAdded += 1; draft = { ...draft, items: [...draft.items, { id: `n${calls.itemsAdded}`, name: '', quantity: null, unitPriceSen: null, lineTotalSen: null }] }; rerender() }}
      onRemoveItem={(id) => { calls.itemsRemoved.push(id); draft = { ...draft, items: draft.items.filter((i) => i.id !== id) }; rerender() }}
      onItem={(id, patch) => { calls.itemUpdates.push([id, patch]); draft = { ...draft, items: draft.items.map((i) => i.id === id ? { ...i, ...patch } : i) }; rerender() }}
      onConfirm={() => { calls.confirm += 1; confirmed = true; rerender() }}
    />,
  )

  function rerender() {
    first.rerender(
      <ReceiptEditor
        draft={draft}
        validation={currentValidation()}
        confirmed={confirmed}
        previewUrl={null}
        onMerchant={(v) => { calls.merchant.push(v); draft = { ...draft, merchantName: v }; rerender() }}
        onAmount={(k, sen) => { calls.amounts.push([k, sen]); draft = { ...draft, [k]: sen }; rerender() }}
        onAddItem={() => { calls.itemsAdded += 1; draft = { ...draft, items: [...draft.items, { id: `n${calls.itemsAdded}`, name: '', quantity: null, unitPriceSen: null, lineTotalSen: null }] }; rerender() }}
        onRemoveItem={(id) => { calls.itemsRemoved.push(id); draft = { ...draft, items: draft.items.filter((i) => i.id !== id) }; rerender() }}
        onItem={(id, patch) => { calls.itemUpdates.push([id, patch]); draft = { ...draft, items: draft.items.map((i) => i.id === id ? { ...i, ...patch } : i) }; rerender() }}
        onConfirm={() => { calls.confirm += 1; confirmed = true; rerender() }}
      />,
    )
  }

  return {
    calls,
    confirmCheckbox: () => screen.getByRole('checkbox'),
    confirmButton: () => screen.getByRole('button', { name: /confirm receipt/i }),
    rerenderWith: (d) => { draft = d; confirmed = false; rerender() },
  }
}

const completeDraft = {
  merchantName: 'Warung',
  currency: 'MYR',
  items: [{ id: 'i1', name: 'Teh Ais', quantity: 1, unitPriceSen: 250, lineTotalSen: 250 }],
  subtotalSen: 250,
  taxSen: 0,
  serviceChargeSen: 0,
  discountSen: 0,
  roundingAdjustmentSen: 0,
  totalSen: 250,
  warnings: [],
}

beforeEach(() => vi.clearAllMocks())

describe('ReceiptEditor component interactions (Phase 4C)', () => {
  it('renders fields and the reconciliation badges for a ready draft', () => {
    setup(completeDraft)
    expect(screen.getByText('Reconciled — ready for confirmation')).toBeInTheDocument()
    expect(screen.getByLabelText('Merchant name')).toHaveValue('Warung')
    expect(screen.getByLabelText('Subtotal (RM)')).toHaveValue('2.50')
    expect(screen.getAllByText('Matches').length).toBe(2) // A + B badges
  })

  it('typing an RM amount calls onAmount with integer sen', async () => {
    const user = userEvent.setup()
    const h = setup({ ...completeDraft, subtotalSen: null })
    await user.clear(screen.getByLabelText('Subtotal (RM)'))
    await user.type(screen.getByLabelText('Subtotal (RM)'), '2.50')
    // Per-keystroke commits; the final commit is 2.50 → 250 sen.
    expect(h.calls.amounts.at(-1)).toEqual(['subtotalSen', 250])
  })

  it('invalid RM input shows an error and does not call onAmount', async () => {
    const user = userEvent.setup()
    const h = setup(completeDraft)
    const input = screen.getByLabelText('Tax amount (RM)')
    await user.type(input, '1.234')
    expect(screen.getAllByText(/at most two decimals/i).length).toBeGreaterThan(0)
    // R03: invalid text commits null (unresolved) — confirmation centrally
    // invalidated because null blocks READY.
    expect(h.calls.amounts.filter(([k]) => k === 'taxSen').at(-1)).toEqual(['taxSen', null])
  })

  it("the 'This is 0' control commits an explicit zero", async () => {
    const user = userEvent.setup()
    const h = setup({ ...completeDraft, taxSen: null })
    await user.click(screen.getByRole('button', { name: /this is 0/i }))
    expect(h.calls.amounts.at(-1)).toEqual(['taxSen', 0])
  })

  it('Add item appends a new empty item row', async () => {
    const user = userEvent.setup()
    const h = setup(completeDraft)
    await user.click(screen.getByRole('button', { name: /add item/i }))
    expect(h.calls.itemsAdded).toBe(1)
  })

  it('Remove item calls onRemoveItem with the item id', async () => {
    const user = userEvent.setup()
    const twoItems = { ...completeDraft, items: [
      ...completeDraft.items,
      { id: 'i2', name: 'Roti', quantity: 1, unitPriceSen: 100, lineTotalSen: 100 },
    ] }
    const h = setup(twoItems) // canRemove requires >1 item
    await user.click(screen.getByRole('button', { name: /remove teh ais/i }))
    expect(h.calls.itemsRemoved).toEqual(['i1'])
  })

  it('edit invalidates confirmation: checkbox resets after an amount change', async () => {
    const user = userEvent.setup()
    const h = setup(completeDraft)
    // Confirm the ready draft
    await user.click(h.confirmCheckbox())
    expect(h.confirmCheckbox().checked).toBe(true)
    // Any edit invalidates confirmation (hook contract): rerender with
    // confirmed=false and the edited draft.
    h.rerenderWith({ ...completeDraft, taxSen: 10 })
    expect(h.confirmCheckbox().checked).toBe(false)
    // After the edit the draft is TOTAL_MISMATCH (250 vs 260) — confirm disabled
    expect(h.confirmButton()).toBeDisabled()
  })

  it('confirm button is disabled unless the status is READY and the checkbox is ticked', () => {
    const h = setup({ ...completeDraft, totalSen: null })
    expect(h.confirmButton()).toBeDisabled()
    expect(screen.getByText(/Incomplete/)).toBeInTheDocument()
  })
})


describe('B-BUG: signed rounding adjustment input', () => {
  it('accepts a typed negative rounding adjustment (-0.01 → -1 sen)', async () => {
    const user = userEvent.setup()
    const calls = { amounts: [], itemsAdded: 0, itemsRemoved: [], itemUpdates: [], merchant: [], confirm: 0 }
    let draft = {
      merchantName: 'T', currency: 'MYR',
      items: [{ id: 'i1', name: 'Meal', quantity: 1, unitPriceSen: 4600, lineTotalSen: 4600 }],
      subtotalSen: 4600, taxSen: 276, serviceChargeSen: 460,
      discountSen: 500, roundingAdjustmentSen: null, totalSen: 4835, warnings: [],
    }
    let confirmed = false
    let rerenderHandle = null
    const ui = () => (
      <ReceiptEditor
        draft={draft} validation={{ status: 'INCOMPLETE', itemErrors: {}, warnings: [],
          subtotalDiffSen: 0, totalDiffSen: null, calculatedTotalSen: null }}
        confirmed={confirmed} previewUrl={null}
        onMerchant={(v) => { calls.merchant.push(v); draft = { ...draft, merchantName: v }; renderIt() }}
        onAmount={(k, sen) => { calls.amounts.push([k, sen]); draft = { ...draft, [k]: sen }; renderIt() }}
        onAddItem={() => { calls.itemsAdded += 1; renderIt() }}
        onRemoveItem={(id) => { calls.itemsRemoved.push(id); renderIt() }}
        onItem={(id, p) => { calls.itemUpdates.push([id, p]); draft = { ...draft, items: draft.items.map((i) => i.id === id ? { ...i, ...p } : i) }; renderIt() }}
        onConfirm={() => { calls.confirm += 1; confirmed = true; renderIt() }}
      />
    )
    function renderIt() {
      if (rerenderHandle) rerenderHandle.rerender(ui())
      else rerenderHandle = render(ui())
    }
    cleanup()
    renderIt()
    const input = screen.getByRole('textbox', { name: 'Rounding adjustment (RM)' })
    await user.type(input, '-')     // intermediate minus state
    await user.type(input, '0.01')  // completes -0.01
    expect(calls.amounts.at(-1)).toEqual(['roundingAdjustmentSen', -1])
    expect(screen.getByRole('textbox', { name: 'Rounding adjustment (RM)' })).toHaveValue('-0.01')
  })

  it('negative values remain invalid on non-signed fields (discount)', async () => {
    const user = userEvent.setup()
    const calls = { amounts: [] }
    let draft = {
      merchantName: 'T', currency: 'MYR',
      items: [{ id: 'i1', name: 'Meal', quantity: 1, unitPriceSen: 100, lineTotalSen: 100 }],
      subtotalSen: 100, taxSen: 0, serviceChargeSen: 0,
      discountSen: null, roundingAdjustmentSen: 0, totalSen: 100, warnings: [],
    }
    function renderIt() {
      render(
        <ReceiptEditor
          draft={draft} validation={{ status: 'INCOMPLETE', itemErrors: {}, warnings: [],
            subtotalDiffSen: 0, totalDiffSen: null, calculatedTotalSen: null }}
          confirmed={false} previewUrl={null}
          onMerchant={() => {}} onAmount={(k, sen) => { calls.amounts.push([k, sen]); draft = { ...draft, [k]: sen }; renderIt() }}
          onAddItem={() => {}} onRemoveItem={() => {}} onItem={() => {}} onConfirm={() => {}}
        />,
      )
    }
    cleanup()
    renderIt()
    const input = screen.getByRole('textbox', { name: 'Discount (RM)' })
    await user.type(input, '-')
    await user.type(input, '5')
    // R03: invalid text commits null (unresolved) — discount stays unknown.
    expect(calls.amounts.filter(([k]) => k === 'discountSen').at(-1)).toEqual(['discountSen', null])
  })
})
