// @vitest-environment jsdom
/**
 * Phase 9C (UX-002): unified calculation controls for AI and manual receipts.
 *
 * Verifies the rendered behavior of the shared ReceiptEditor for AI-scanned
 * drafts: extracted values preserved, opt-in auto line calculation, discount
 * overwrite confirmation, Calculate unit price action, inferred rate display,
 * rate opt-in confirmation, and manual-entry parity.
 *
 * A single Harness owns the draft hook (and exposes it via the module-level
 * `store`) so rendered UI state and hook assertions always refer to the same
 * draft instance.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef } from 'react'
import { useReceiptDraft } from '../src/hooks/useReceiptDraft'
import ReceiptEditor from '../src/components/receipt/ReceiptEditor'

// This file is a test harness: it intentionally synchronizes render output
// with module-level handles and accesses refs during render so assertions
// target the exact draft instance the editor displays.
/* eslint-disable react-hooks/refs, react-hooks/immutability */

// The harness exposes the hook's return via this ref so tests can assert on
// the same draft instance the rendered editor displays.
const holderRef = { current: null }

function Harness({ scan, manualSetup }) {
  const store = useReceiptDraft('room-ux2')
  const pendingSetupRef = useRef(null)
  // Test harness: expose the hook's return so assertions target the same
  // draft instance the editor renders.
   
  // the hook's return so assertions target the same draft instance the editor
  // renders.
  holderRef.current = store
  // Initialize synchronously before first paint. setState from the render
  // body doesn't update `store.draft` in the same pass, so a manual-setup
  // callback is deferred to the next render (when the empty draft exists).
  if (store.draft === null) {
    if (scan) {
      const seq = store.startScan()
      store.loadFromScan(scan, seq)
      if (manualSetup) manualSetup(store)
    } else {
      store.startManualEntry()
      pendingSetupRef.current = manualSetup
    }
  } else if (pendingSetupRef.current) {
    // Test harness only: run the deferred manual setup once the empty draft
    // has materialized.
    const fn = pendingSetupRef.current
    pendingSetupRef.current = null
    if (fn) fn(store)
  }
  return (
    <ReceiptEditor
      draft={store.draft}
      validation={store.validation}
      confirmed={store.confirmed}
      previewUrl={null}
      onMerchant={store.updateMerchant}
      onAmount={store.updateFinancialField}
      onRate={store.setRateCharge}
      onRestoreRateAuto={store.restoreRateChargeAuto}
      onRestoreSubtotalAuto={store.restoreSubtotalAuto}
      onAddItem={store.addItem}
      onRemoveItem={store.removeItem}
      onItem={store.updateItem}
      onResolveAdjustment={store.resolveAdjustment}
      onConfirm={store.confirm}
      onPublish={vi.fn()}
      publishing={false}
    />
  )
}

describe('Phase 9C (UX-002): unified calculation controls', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('AI extracted values preserved on initial load (line totals, unit prices, subtotal)', () => {
    render(<Harness scan={{
      currency: 'MYR', merchantName: 'Starbucks',
      items: [
        { name: 'Duo Cocoa Mocha', quantity: 1, unitPriceSen: 1850, lineTotalSen: 1295 },
        { name: 'Apricot & Peach', quantity: 1, unitPriceSen: 1950, lineTotalSen: 900 },
      ],
      subtotalSen: 2195, taxSen: 132, serviceChargeSen: 0, discountSen: 0,
      roundingAdjustmentSen: -2, totalSen: 2325, warnings: [],
    }} />)
    const d = holderRef.current.draft
    expect(d.items[0].lineTotalSen).toBe(1295)
    expect(d.items[1].lineTotalSen).toBe(900)
    expect(d.subtotalSen).toBe(2195)
    expect(d.totalSen).toBe(2325)
    // Folded/discounted lines (qty × unit ≠ line) start in override mode so
    // the extracted net totals are never silently recalculated.
    expect(d.items[0].lineTotalAuto).toBe(false)
    expect(d.items[1].lineTotalAuto).toBe(false)
    // The editor shows the extracted line totals, not recalculated ones.
    expect(screen.getByRole('textbox', { name: /Line total for Duo Cocoa Mocha/i }))
      .toHaveValue('12.95')
    expect(screen.getByRole('textbox', { name: /Line total for Apricot & Peach/i }))
      .toHaveValue('9.00')
  })

  it('AI opt-in auto line calculation: use-auto recalculates from qty × unit', async () => {
    const user = userEvent.setup()
    render(<Harness scan={{
      currency: 'MYR', merchantName: 'Test',
      items: [{ name: 'Coffee', quantity: 2, unitPriceSen: 600, lineTotalSen: 1100 }],
      subtotalSen: 1100, taxSen: 0, serviceChargeSen: 0, discountSen: 0,
      roundingAdjustmentSen: 0, totalSen: 1100, warnings: [],
    }} />)
    // "use auto" chip: recalculates 2 × 600 = 1200 (leader opt-in).
    await user.click(screen.getByRole('button', { name: /return line total to automatic calculation/i }))
    const lineInput = screen.getByRole('textbox', { name: /Line total for Coffee/i })
    expect(lineInput).toHaveValue('12.00')
    expect(holderRef.current.draft.items[0].lineTotalSen).toBe(1200)
    expect(holderRef.current.draft.items[0].lineTotalAuto).toBe(true)
  })

  it('discounted line-total overwrite confirmation: recalculate requires explicit confirm', async () => {
    const user = userEvent.setup()
    render(<Harness scan={{
      currency: 'MYR', merchantName: 'Test',
      items: [{ name: 'Promo Item', quantity: 1, unitPriceSen: 1850, lineTotalSen: 1295, itemLevelDiscountSen: 555 }],
      subtotalSen: 1295, taxSen: 0, serviceChargeSen: 0, discountSen: 0,
      roundingAdjustmentSen: 0, totalSen: 1295, warnings: [],
    }} />)
    // "use auto" on a discounted line opens the confirmation (never silent):
    await user.click(screen.getByRole('button', { name: /return line total to automatic calculation/i }))
    expect(screen.getByText(/removing the discount/i)).toBeInTheDocument()
    // Line total unchanged until confirmed:
    expect(holderRef.current.draft.items[0].lineTotalSen).toBe(1295)
    // "Keep discount" cancels without any change:
    await user.click(screen.getByRole('button', { name: /keep discount/i }))
    expect(holderRef.current.draft.items[0].lineTotalSen).toBe(1295)
    // Confirm → recalculates to qty × original unit (1850), discount removed.
    await user.click(screen.getByRole('button', { name: /return line total to automatic calculation/i }))
    await user.click(screen.getByRole('button', { name: /confirm removing the item-level discount and recalculating/i }))
    expect(holderRef.current.draft.items[0].lineTotalSen).toBe(1850)
    expect(holderRef.current.draft.items[0].itemLevelDiscountSen).toBeUndefined()
  })

  it('exact unit-price derivation: Calculate unit price fills line ÷ qty', async () => {
    const user = userEvent.setup()
    render(<Harness manualSetup={(s) => {
      const id = s.draft.items[0].id
      s.updateItem(id, { name: 'Roti', quantity: 2, lineTotalSen: 400, lineTotalAuto: false, unitPriceSen: null })
    }} />)
    // No unit price entered — the explicit Calculate action derives 400 ÷ 2
    // (auto-derivation didn't run because the patch carried unitPriceSen: null
    // explicitly, so the value stays unknown until the leader acts).
    const calc = screen.getByRole('button', { name: /calculate unit price for roti/i })
    await user.click(calc)
    expect(holderRef.current.draft.items[0].unitPriceSen).toBe(200)
    expect(holderRef.current.draft.items[0].unitPriceDerived).toBe(true)
    expect(screen.getAllByText(/derived/i).length).toBeGreaterThan(0)
    // After derivation the action disappears (never overwrites an existing
    // price) and the derived label shows the computed value.
    expect(screen.queryByRole('button', { name: /calculate unit price for roti/i })).toBeNull()
  })

  it('non-divisible line totals: no Calculate action, guidance shown instead', () => {
    render(<Harness manualSetup={(s) => {
      const id = s.draft.items[0].id
      s.updateItem(id, { name: 'Shared', quantity: 3 })
      s.updateItem(id, { lineTotalSen: 1000, lineTotalAuto: false })
    }} />)
    expect(screen.queryByRole('button', { name: /calculate unit price/i })).toBeNull()
    expect(screen.getByText(/doesn't divide evenly by 3/i)).toBeInTheDocument()
  })

  it('original unit prices never overwritten by the calculate action', () => {
    render(<Harness manualSetup={(s) => {
      const id = s.draft.items[0].id
      s.updateItem(id, { name: 'A', quantity: 1, unitPriceSen: 1850 })
      s.updateItem(id, { lineTotalSen: 1295, lineTotalAuto: false })
      s.calculateUnitPrice(id)
    }} />)
    // Unit price already present — calculateUnitPrice is a no-op.
    expect(holderRef.current.draft.items[0].unitPriceSen).toBe(1850)
    expect(holderRef.current.draft.items[0].unitPriceDerived).toBe(false)
  })

  it('AI inferred tax and service charge rates display as approximate', () => {
    render(<Harness scan={{
      currency: 'MYR', merchantName: 'Test',
      items: [{ name: 'Meal', quantity: 1, unitPriceSen: 10000, lineTotalSen: 10000 }],
      subtotalSen: 10000, taxSen: 600, serviceChargeSen: 1000, discountSen: 0,
      roundingAdjustmentSen: 0, totalSen: 11600, warnings: [],
    }} />)
    expect(screen.getByText(/Effective rate: 6% of subtotal/i)).toBeInTheDocument()
    expect(screen.getByText(/Effective rate: 10% of subtotal/i)).toBeInTheDocument()
    expect(screen.getAllByText(/not a confirmed restaurant rate/i).length).toBeGreaterThan(0)
    // Extracted amounts still shown as the authoritative values.
    expect(holderRef.current.draft.taxSen).toBe(600)
    expect(holderRef.current.draft.serviceChargeSen).toBe(1000)
  })

  it('explicit rate activation on AI drafts requires confirmation before replacing extracted amounts', async () => {
    const user = userEvent.setup()
    render(<Harness scan={{
      currency: 'MYR', merchantName: 'Test',
      items: [{ name: 'Meal', quantity: 1, unitPriceSen: 10000, lineTotalSen: 10000 }],
      subtotalSen: 10000, taxSen: 550, serviceChargeSen: 900, discountSen: 0,
      roundingAdjustmentSen: 0, totalSen: 11450, warnings: [],
    }} />)
    // Extracted amounts unchanged while rates are in manual mode:
    expect(holderRef.current.draft.taxSen).toBe(550)
    expect(holderRef.current.draft.serviceChargeSen).toBe(900)
    // Requesting the rate-based calculation on an AI draft (preset button —
    // jsdom cannot fire range-input change events) opens a confirmation
    // before replacing the extracted amount — never silent.
    const taxGroup = screen.getByRole('group', { name: /tax rate presets/i })
    await user.click([...taxGroup.querySelectorAll('button')].find((b) => b.textContent === '6%'))
    expect(screen.getByText(/would replace it with a calculated amount/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /confirm replacing the extracted tax amount/i })).toBeInTheDocument()
    // Amounts unchanged until explicitly confirmed:
    expect(holderRef.current.draft.taxSen).toBe(550)
    // Confirming applies the rate-based amount (6% × 100.00):
    await user.click(screen.getByRole('button', { name: /confirm replacing the extracted tax amount/i }))
    expect(holderRef.current.draft.taxSen).toBe(600)
    expect(holderRef.current.draft.taxRateMode).toBe('auto')
  })

  it('unknown AI amounts remain unknown (no zero default)', () => {
    render(<Harness scan={{
      currency: 'MYR', merchantName: 'Test',
      items: [{ name: 'Meal', quantity: 1, unitPriceSen: 1000, lineTotalSen: 1000 }],
      subtotalSen: 1000, taxSen: null, serviceChargeSen: null, discountSen: null,
      roundingAdjustmentSen: null, totalSen: null, warnings: [],
    }} />)
    expect(holderRef.current.draft.taxSen).toBeNull()
    expect(holderRef.current.draft.serviceChargeSen).toBeNull()
    expect(holderRef.current.draft.discountSen).toBeNull()
    expect(holderRef.current.draft.totalSen).toBeNull()
  })

  it('manual receipt entry retains auto subtotal and line defaults', () => {
    render(<Harness manualSetup={(s) => {
      const id = s.draft.items[0].id
      s.updateItem(id, { name: 'Meal', quantity: 2, unitPriceSen: 600 })
    }} />)
    expect(holderRef.current.draft.subtotalAuto).toBe(true)
    expect(holderRef.current.draft.items[0].lineTotalAuto).toBe(true)
    expect(holderRef.current.draft.items[0].lineTotalSen).toBe(1200)
    expect(holderRef.current.draft.subtotalSen).toBe(1200)
  })
})
