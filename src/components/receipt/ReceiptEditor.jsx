import { useState } from 'react'
import { Plus, Trash2, CheckCircle2, ShieldCheck, ImageIcon, Calculator } from 'lucide-react'
import Button from '../common/Button'
import Card from '../common/Card'
import Input from '../common/Input'
import StatusBadge from '../common/StatusBadge'
import { formatMYR } from '../../utils/currency'
import { parseRMInput, senToRMInput, parseQuantityInput } from '../../utils/moneyInput'
import { autoExpectedTotal } from '../../utils/receiptEditor'

/**
 * ReceiptEditor — editable receipt draft (Phase 4C).
 * Mobile-first: numeric keyboards (inputMode), large touch targets, inline
 * validation per field, explicit "is 0" controls for absent charges, and the
 * original receipt image shown alongside for reference.
 */

/**
 * Phase 9B.3: percentage slider + amount input for one charge (tax or
 * service charge). `rateMode` 'auto' = amount computed from rate × subtotal
 * (slider/percentage editable, amount read-only); 'manual' = amount editable
 * (slider still visible as a convenience and switches back to auto on use).
 * `effectiveBp` is the inferred rate of an AI-extracted amount (display only).
 */
function RateChargeControl({
  label, kind, subtotalSen, amount, rateMode, rateBp, effectiveBp,
  onRate, onAmount, onRestoreAuto, error, maxPercent, presets, aiExtracted = false,
}) {
  const isAuto = rateMode === 'auto'
  const [amountError, setAmountError] = useState(null)
  // Phase 9C (UX-002): for AI-extracted charges, the first attempt to switch
  // to rate-based calculation requires explicit confirmation (never silent).
  // The requested rate is held in this state (null = no pending request) so
  // the confirm button applies exactly what the leader asked for — not the
  // stale rateBp prop.
  const [confirmRateSwitch, setConfirmRateSwitch] = useState(null)
  function requestRate(bp) {
    if (aiExtracted && !isAuto && confirmRateSwitch === null) {
      setConfirmRateSwitch(bp)
      return
    }
    setConfirmRateSwitch(null)
    onRate(bp)
  }
  // Local text state (mirrors AmountInput): the DOM input holds the user's
  // text; the underlying sen value changes externally (rate auto-calc) and
  // re-syncs only when the user isn't mid-typing.
  const [text, setText] = useState(senToRMInput(amount))
  const displayedText = senToRMInput(amount)
  if (text !== displayedText && text === '' && amount !== null) {
    setText(displayedText)
  }
  // Slider percentage (basis points → percent, 0.5 steps enforced by step).
  const sliderBp = isAuto ? rateBp : (subtotalSen > 0
    ? Math.round((amount * 10000) / subtotalSen) : 0)
  const percent = (sliderBp / 100).toLocaleString('en-MY', {
    minimumFractionDigits: sliderBp % 100 === 0 ? 0 : 1,
    maximumFractionDigits: 1,
  })
  const sliderMaxBp = maxPercent * 100
  return (
    <div className="rounded-xl border border-line p-3">
      <div className="flex items-center justify-between gap-2">
        <label className="text-sm font-medium text-ink" htmlFor={`${kind}-rate`}>
          {label} rate
        </label>
        <span className="font-semibold text-primary-dark">{percent}%</span>
      </div>
      <input
        id={`${kind}-rate`}
        type="range"
        min={0}
        max={sliderMaxBp}
        step={50}
        value={Math.min(sliderBp, sliderMaxBp)}
        onChange={(e) => requestRate(Number(e.target.value))}
        aria-label={`${label} rate percentage`}
        className="mt-2 w-full accent-primary"
      />
      {confirmRateSwitch !== null && (
        <div role="alert" className="mt-2 rounded-xl bg-amber-50 p-3 text-xs">
          <p>
            This {label.toLowerCase()} amount (RM{senToRMInput(amount) || '—'}) was
            extracted from the receipt. Switching to the{' '}
            <span className="font-semibold">{(confirmRateSwitch / 100).toFixed(2)}%</span> rate
            would replace it with a calculated amount.
          </p>
          <div className="mt-1.5 flex gap-1.5">
            <button type="button"
              className="min-h-8 rounded-full bg-amber-100 px-2.5 font-semibold text-warning"
              onClick={() => { const bp = confirmRateSwitch; setConfirmRateSwitch(null); onRate(bp) }}
              aria-label={`Confirm replacing the extracted ${label} amount with the calculated amount`}>
              Replace extracted amount
            </button>
            <button type="button"
              className="min-h-8 rounded-full border border-line px-2.5 font-semibold text-ink-secondary"
              onClick={() => setConfirmRateSwitch(null)}>
              Keep extracted amount
            </button>
          </div>
        </div>
      )}
      <div className="mt-1 flex items-center gap-2">
        <label className="text-xs font-medium text-ink-secondary" htmlFor={`${kind}-percent-input`}>
          Exact %
        </label>
        <input
          id={`${kind}-percent-input`}
          type="text"
          inputMode="decimal"
          defaultValue={percent}
          key={percent}
          onChange={(e) => {
            const v = parseFloat(e.target.value)
            if (!Number.isNaN(v) && v >= 0) onRate(Math.round(v * 100))
          }}
          aria-label={`${label} exact percentage`}
          className="w-20 rounded-xl border border-line px-2.5 py-2 text-sm min-h-9
            focus:outline-2 focus:outline-offset-1 focus:outline-primary"
        />
        <span className="text-xs text-ink-secondary">% of subtotal</span>
      </div>
      <div className="mt-1 flex gap-1.5" role="group" aria-label={`${label} rate presets`}>
        {presets.map((p) => (
          <button key={p} type="button"
            onClick={() => requestRate(p * 100)}
            className={`min-h-8 rounded-full px-2.5 text-xs font-semibold
              ${sliderBp === p * 100
                ? 'bg-primary text-white'
                : 'border border-primary/40 text-primary hover:bg-primary-soft'}`}>
            {p}%
          </button>
        ))}
      </div>
      <div className="mt-2">
        <label className="text-xs font-medium text-ink-secondary" htmlFor={`${kind}-amount`}>
          {label} amount (RM)
        </label>
        {isAuto ? (
          <div className="flex items-center gap-2">
            <input
              id={`${kind}-amount`}
              type="text"
              inputMode="decimal"
              value={displayedText}
              readOnly
              aria-label={`${label} amount (RM) — calculated from rate`}
              className="mt-1 w-full rounded-xl border border-primary/30 bg-primary-soft/40 px-3.5 py-2.5 text-base min-h-11"
            />
            <button type="button"
              onClick={() => onAmount(amount)}
              aria-label={`Enter ${label} amount manually instead of calculating from the rate`}
              className="mt-1 min-h-9 shrink-0 rounded-xl border border-primary/40 px-2.5 text-xs font-semibold text-primary hover:bg-primary-soft">
              Enter manually
            </button>
          </div>
        ) : (
          <input
            id={`${kind}-amount`}
            type="text"
            inputMode="decimal"
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              const parsed = parseRMInput(e.target.value)
              if (!parsed.ok) {
                setAmountError(parsed.error)
                onAmount(null)
                return
              }
              setAmountError(null)
              onAmount(parsed.sen)
            }}
            placeholder="e.g. 12.50 — leave empty if unknown"
            aria-invalid={amountError || error ? true : undefined}
            className={`mt-1 w-full rounded-xl border px-3.5 py-2.5 text-base min-h-11
              focus:outline-2 focus:outline-offset-1 focus:outline-primary
              ${amountError || error ? 'border-error' : 'border-line'}`}
          />
        )}
        {(amountError || error) && (
          <p role="alert" className="mt-1 text-sm text-error">{amountError ?? error}</p>
        )}
        {effectiveBp !== null && !isAuto && (
          <p className="mt-1 text-xs text-ink-secondary">
            Effective rate: {(effectiveBp / 100).toLocaleString('en-MY', {
              maximumFractionDigits: 2,
            })}% of subtotal — inferred from the extracted amount, not a
            confirmed restaurant rate. Moving the slider or editing the
            percentage recalculates the amount.
          </p>
        )}
        {!isAuto && amount === 0 && (
          <span className="mr-2 inline-flex rounded-full bg-green-100 px-2 py-0.5 text-xs font-semibold text-success">is 0</span>
        )}
        {!isAuto && (
          <div className="mt-1 flex items-center gap-2">
            {amount === null && (
              <button type="button"
                onClick={() => {
                  setAmountError(null)
                  onAmount(0)
                }}
                className="min-h-8 rounded-full border border-primary/40 bg-primary-soft/50 px-2.5 text-xs font-semibold text-primary-dark hover:bg-primary-soft">
                This is 0
              </button>
            )}
            <button type="button" onClick={onRestoreAuto}
              className="min-h-8 rounded-full border border-primary/40 px-2.5 text-xs font-semibold text-primary hover:bg-primary-soft"
              aria-label={`Return ${label} to percentage-based calculation`}>
              use {percent}% rate
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

/** RM text input bound to a nullable integer-sen value.
 *  `signed` allows negative amounts (rounding adjustment only). */
function AmountInput({ label, value, onChange, error, hint, signed = false,
  auto = false, onRestoreAuto }) {
  const [text, setText] = useState(senToRMInput(value, { allowNegative: signed }))
  const [localError, setLocalError] = useState(null)
  // Re-sync when the underlying value is replaced (e.g. scan load).
  const displayed = senToRMInput(value, { allowNegative: signed })
  if (text !== displayed && text === '' && value !== null) {
    setText(displayed)
  }
  function commit(next) {
    // R03: invalid text sets the field to null (unresolved) with the error
    // shown — the previous valid value is NOT retained, and confirmation/
    // publication are centrally blocked because null prevents READY.
    setText(next)
    const parsed = parseRMInput(next, { allowNegative: signed })
    if (!parsed.ok) {
      setLocalError(parsed.error)
      onChange(null)
      return
    }
    setLocalError(null)
    onChange(parsed.sen)
  }
  function markZero() {
    commit('0.00')
  }
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <label className="text-sm font-medium text-ink">{label}</label>
        {auto ? (
          <span className="rounded-full bg-primary-soft px-2 py-0.5 text-[10px] font-semibold text-primary-dark">auto</span>
        ) : onRestoreAuto && !signed ? (
          <button type="button" onClick={onRestoreAuto}
            className="min-h-8 rounded-full border border-primary/40 px-2.5 text-xs font-semibold text-primary hover:bg-primary-soft"
            aria-label={`Return ${label} to automatic calculation`}>
            use auto
          </button>
        ) : null}
        {value === 0 ? (
          <StatusBadge tone="success" label="is 0" />
        ) : value === null ? (
          !signed && (
            <button type="button" onClick={markZero}
              className="min-h-8 rounded-full border border-primary/40 bg-primary-soft/50 px-2.5 text-xs font-semibold text-primary-dark hover:bg-primary-soft">
              This is 0
            </button>
          )
        ) : null}
      </div>
      <input
        type="text"
        inputMode={signed ? 'text' : 'decimal'}
        value={text}
        onChange={(e) => commit(e.target.value)}
        onFocus={(e) => {
          // Auto-filled value: selecting everything on focus means the first
          // typed character REPLACES it instead of appending to it.
          if (auto) e.target.select()
        }}
        placeholder={signed ? 'e.g. -0.01 or 0.02' : 'e.g. 12.50 — leave empty if unknown'}
        aria-label={label}
        aria-invalid={localError || error ? true : undefined}
        className={`mt-1 w-full rounded-xl border px-3.5 py-2.5 text-base min-h-11
          focus:outline-2 focus:outline-offset-1 focus:outline-primary
          ${localError || error ? 'border-error' : 'border-line'}`}
      />
      {(localError || error) && (
        <p role="alert" className="mt-1 text-sm text-error">{localError ?? error}</p>
      )}
      {hint && !localError && !error && <p className="mt-1 text-xs text-ink-secondary">{hint}</p>}
    </div>
  )
}

/** One editable receipt item row.
 *  `lineTotalAuto` items recalculate their line total from quantity × unit
 *  price; editing the line field creates an explicit override (chip lets the
 *  user return to automatic). AI-drafted items (flag unset) are never
 *  auto-calculated. */
function ItemRow({ item, errors, onChange, onRemove, canRemove }) {
  const isAuto = item.lineTotalAuto === true
  const isOverride = item.lineTotalAuto === false &&
    (item.quantity !== null || item.unitPriceSen !== null)
  // Phase 9C (UX-002): switching an item-level-discounted line to auto
  // calculation would overwrite the net total with qty × original unit —
  // requires explicit confirmation (never silent).
  const [confirmAutoOverride, setConfirmAutoOverride] = useState(false)
  const hasDiscount = item.itemLevelDiscountSen !== undefined &&
    item.itemLevelDiscountSen !== null
  function requestRestoreAuto() {
    if (hasDiscount) {
      setConfirmAutoOverride(true)
    } else {
      onChange({ lineTotalAuto: true })
    }
  }
  const [qtyText, setQtyText] = useState(
    item.quantity === null ? '' : String(item.quantity),
  )
  const [unitText, setUnitText] = useState(senToRMInput(item.unitPriceSen))
  const [lastSelfSetUnit, setLastSelfSetUnit] = useState(item.unitPriceSen)
  // Phase 9A.5: mirror a DERIVED unit price into the visible input. The draft
  // value changes externally (derivation), so we re-sync whenever it differs
  // from both the text and the value our own last commit produced — mid-typing
  // states are preserved because the text matches the last self-set value.
  const displayedUnit = senToRMInput(item.unitPriceSen)
  if (item.unitPriceDerived === true && displayedUnit !== '' &&
      unitText !== displayedUnit && item.unitPriceSen !== lastSelfSetUnit) {
    setUnitText(displayedUnit)
  }
  // Phase 9A.5: non-divisible guidance — quantity and line total exist and
  // are valid but don't divide evenly (e.g. qty 3, RM 10.00). The user must
  // resolve it manually; we explain why no unit price was derived.
  const nonDivisible = item.unitPriceSen === null &&
    Number.isInteger(item.quantity) && item.quantity >= 1 &&
    item.lineTotalSen !== null && item.lineTotalSen >= 0 &&
    item.lineTotalSen % item.quantity !== 0
  const [lineText, setLineText] = useState(senToRMInput(item.lineTotalSen))
  // In auto mode the line input always mirrors the calculated value (including
  // qty/unit-driven recalculation and restore-to-auto). In override mode the
  // text is the user's own and is never rewritten.
  const isAutoItem = item.lineTotalAuto === true
  const displayedLine = senToRMInput(item.lineTotalSen)
  if (isAutoItem && lineText !== displayedLine) {
    setLineText(displayedLine)
  }

  function commitQuantity(next) {
    setQtyText(next)
    const parsed = parseQuantityInput(next)
    if (!parsed.ok) {
      onChange({ quantity: null }) // R03: invalid → unresolved → blocks READY
      return
    }
    onChange({ quantity: parsed.quantity })
  }
  function commitUnit(next) {
    setUnitText(next)
    const parsed = parseRMInput(next)
    if (!parsed.ok) {
      // R03: invalid → unresolved. A manual edit also clears any derived
      // marker (the derived value is no longer authoritative).
      setLastSelfSetUnit(null)
      onChange({ unitPriceSen: null, unitPriceDerived: false })
      return
    }
    setLastSelfSetUnit(parsed.sen)
    onChange({ unitPriceSen: parsed.sen, unitPriceDerived: false })
  }
  function commitLine(next) {
    setLineText(next)
    const parsed = parseRMInput(next)
    if (!parsed.ok) {
      // Invalid text = unresolved AND breaks auto mode (an override with an
      // error the user must fix).
      onChange({ lineTotalSen: null, lineTotalAuto: false })
      return
    }
    // Any manual line edit is an explicit override — even a value matching
    // the auto calculation (the user chose to take control).
    onChange({ lineTotalSen: parsed.sen, lineTotalAuto: false })
  }

  return (
    <div className="rounded-xl border border-line p-3">
      <div className="flex items-start gap-2">
        <div className="flex-1">
          <Input
            id={`item-name-${item.id}`}
            label="Item name"
            value={item.name}
            onChange={(e) => onChange({ name: e.target.value })}
            error={errors?.name}
            placeholder="e.g. Chicken Chop"
            maxLength={80}
          />
        </div>
        {canRemove && (
          <button type="button" onClick={onRemove} aria-label={`Remove ${item.name || 'item'}`}
            className="mt-6 inline-flex size-11 items-center justify-center rounded-xl text-error hover:bg-red-50">
            <Trash2 aria-hidden="true" className="size-5" />
          </button>
        )}
      </div>
      <div className="mt-2 grid grid-cols-3 gap-2">
        <div>
          <label className="text-xs font-medium text-ink-secondary" htmlFor={`qty-${item.id}`}>Qty</label>
          <input id={`qty-${item.id}`} type="text" inputMode="numeric" value={qtyText}
            onChange={(e) => commitQuantity(e.target.value)} placeholder="e.g. 1"
            aria-label={`Quantity for ${item.name || 'item'}`}
            className={`mt-0.5 w-full rounded-xl border px-3 py-2 text-base min-h-11 ${errors?.quantity ? 'border-error' : 'border-line'}`} />
          {errors?.quantity && <p role="alert" className="text-xs text-error">{errors.quantity}</p>}
        </div>
        <div>
          <div className="flex items-center justify-between gap-1">
            <label className="text-xs font-medium text-ink-secondary" htmlFor={`unit-${item.id}`}>Unit (RM)</label>
            {item.unitPriceDerived === true ? (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-warning">derived</span>
            ) : null}
          </div>
          <input id={`unit-${item.id}`} type="text" inputMode="decimal" value={unitText}
            onChange={(e) => commitUnit(e.target.value)} placeholder="e.g. 3.00"
            onFocus={(e) => { if (item.unitPriceDerived === true) e.target.select() }}
            aria-label={`Unit price for ${item.name || 'item'}`}
            className={`mt-0.5 w-full rounded-xl border px-3 py-2 text-base min-h-11 ${errors?.unitPriceSen ? 'border-error' : 'border-line'}`} />
          {nonDivisible ? (
            <p role="alert" className="mt-1 text-xs text-error">
              Line total doesn't divide evenly by {item.quantity} — enter the
              unit price manually.
            </p>
          ) : errors?.unitPriceSen && (
            <p role="alert" className="text-xs text-error">{errors.unitPriceSen}</p>
          )}
          {(() => {
            // Phase 9C (UX-002): explicit Calculate unit price action — exact
            // integer-sen division only; never overwrites an existing price;
            // derived net prices are labelled as derived, not original.
            if (item.unitPriceSen !== null && item.unitPriceDerived !== true) return null
            if (!Number.isInteger(item.quantity) || item.quantity < 1) return null
            if (item.lineTotalSen === null || item.lineTotalSen < 0) return null
            if (item.lineTotalSen % item.quantity !== 0) return null
            const derived = item.lineTotalSen / item.quantity
            return (
              <div className="mt-1 flex items-center justify-between gap-1">
                {item.unitPriceDerived === true && (
                  <span className="text-[11px] text-ink-secondary">
                    derived {formatMYR(derived)}
                  </span>
                )}
                {item.unitPriceSen === null && (
                  <button type="button"
                    onClick={() => onChange({ unitPriceSen: derived, unitPriceDerived: true })}
                    className="min-h-8 rounded-full border border-primary/40 bg-primary-soft/50 px-2.5 text-xs font-semibold text-primary-dark hover:bg-primary-soft"
                    aria-label={`Calculate unit price for ${item.name || 'item'} from line total ÷ quantity`}>
                    Calculate unit price
                  </button>
                )}
              </div>
            )
          })()}
        </div>
        <div>
          <div className="flex items-center justify-between gap-1">
            <label className="text-xs font-medium text-ink-secondary" htmlFor={`line-${item.id}`}>Line (RM)</label>
            {isAuto ? (
              <span className="rounded-full bg-primary-soft px-2 py-0.5 text-[10px] font-semibold text-primary-dark">auto</span>
            ) : isOverride ? (
              <button type="button"
                onClick={requestRestoreAuto}
                className="min-h-6 rounded-full border border-primary/40 px-2 text-[10px] font-semibold text-primary hover:bg-primary-soft"
                aria-label="Return line total to automatic calculation">
                use auto
              </button>
            ) : null}
          </div>
          {confirmAutoOverride && (
            <div role="alert" className="mt-1 rounded-lg bg-amber-50 p-2 text-[11px]">
              <p>
                This line has an item-level discount (net{' '}
                {formatMYR(item.lineTotalSen)}). Switching to auto recalculates
                it as quantity × original unit price ({' '}
                {formatMYR(item.originalUnitPriceSen ?? (item.quantity ?? 0) * (item.unitPriceSen ?? 0))}), removing the
                discount.
              </p>
              <div className="mt-1 flex gap-1.5">
                <button type="button"
                  className="min-h-7 rounded-full bg-amber-100 px-2 text-[11px] font-semibold text-warning"
                  onClick={() => {
                    setConfirmAutoOverride(false)
                    onChange({ lineTotalAuto: true })
                  }}
                  aria-label="Confirm removing the item-level discount and recalculating">
                  Recalculate anyway
                </button>
                <button type="button"
                  className="min-h-7 rounded-full border border-line px-2 text-[11px] font-semibold text-ink-secondary"
                  onClick={() => setConfirmAutoOverride(false)}>
                  Keep discount
                </button>
              </div>
            </div>
          )}
          <input id={`line-${item.id}`} type="text" inputMode="decimal" value={lineText}
            onChange={(e) => commitLine(e.target.value)} placeholder="18.00"
            onFocus={(e) => { if (isAutoItem) e.target.select() }}
            aria-label={`Line total for ${item.name || 'item'}`}
            className={`mt-0.5 w-full rounded-xl border px-3 py-2 text-base min-h-11 ${errors?.lineTotalSen ? 'border-error' : 'border-line'}`} />
          {errors?.lineTotalSen && <p role="alert" className="text-xs text-error">{errors.lineTotalSen}</p>}
        </div>
      </div>
      {(() => {
        // Phase 9A (BUG-004): item-level discount visibility — informational
        // only; the discounted line total remains authoritative and no
        // additional deduction occurs. Labelled as a line-price adjustment
        // unless the name confirms a promotion (then "item-level discount").
        const { quantity, unitPriceSen } = item
        if (quantity === null || unitPriceSen === null || item.lineTotalSen === null) return null
        const original = quantity * unitPriceSen
        if (!Number.isSafeInteger(original) || original === item.lineTotalSen) return null
        const isPromo = /PROMO|OFF|LESS|VOUCHER|DISCOUNT|REWARD|COUPON/i.test(item.name)
        const savings = original - item.lineTotalSen
        return (
          <p className="mt-1 text-[11px] text-ink-secondary">
            {isPromo ? 'Item-level discount' : 'Line-price adjustment'} — original{' '}
            {formatMYR(original)} · discount {formatMYR(savings)} · discounted
            line <span className="font-semibold">{formatMYR(item.lineTotalSen)}</span>
            {savings > 0 && <> · saved {formatMYR(savings)}</>}
          </p>
        )
      })()}
    </div>
  )
}

const STATUS_META = {
  UNRESOLVED_ADJUSTMENTS: { tone: 'warning', label: 'Unresolved adjustments — leader review required' },
  INCOMPLETE: { tone: 'warning', label: 'Incomplete — fill every amount' },
  INVALID: { tone: 'error', label: 'Invalid — fix the highlighted fields' },
  SUBTOTAL_MISMATCH: { tone: 'warning', label: 'Item lines ≠ subtotal' },
  TOTAL_MISMATCH: { tone: 'warning', label: 'Calculated ≠ printed total' },
  READY: { tone: 'success', label: 'Reconciled — ready for confirmation' },
}

/** Effective rate of an extracted charge amount vs the subtotal (basis
 *  points), or null when either value is unknown. Display-only. */
function effectiveBp(subtotalSen, amountSen) {
  if (subtotalSen === null || subtotalSen <= 0 || amountSen === null) return null
  return Math.round((amountSen * 10000) / subtotalSen)
}

export default function ReceiptEditor({
  draft, validation, confirmed, previewUrl,
  onMerchant, onAmount, onRate, onRestoreRateAuto, onRestoreSubtotalAuto,
  onAddItem, onRemoveItem, onItem, onConfirm, onPublish, onResolveAdjustment,
  publishing = false,
}) {
  // The confirmation lives in the draft store (reset on any edit); the
  // checkbox is a controlled input over that state — never local.
  const meta = STATUS_META[validation.status]
  // Mini-stepper: Upload happens on the page before this editor mounts;
  // Check = reconciliation READY; Publish = confirmed + published upstream.
  const stepIndex = (publishing || confirmed && validation.status === 'READY') ? 2
    : validation.status === 'READY' ? 1 : 0

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">Review & edit receipt</h2>
          <StatusBadge tone={meta.tone} label={meta.label} />
        </div>
        <ol className="mt-2 flex items-center gap-1 text-xs" aria-label="Receipt steps">
          {['Upload', 'Check', 'Publish'].map((label, i) => (
            <li key={label} className="flex items-center gap-1">
              <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold
                ${i < stepIndex ? 'bg-primary-soft text-primary-dark'
                  : i === stepIndex ? 'bg-primary text-white'
                    : 'bg-page text-ink-secondary'}`}>
                {i < stepIndex ? '✓' : i + 1} {label}
              </span>
              {i < 2 && <span aria-hidden="true" className="text-line">→</span>}
            </li>
          ))}
        </ol>
        {previewUrl && (
          <details className="mt-2">
            <summary className="flex cursor-pointer items-center gap-1.5 text-sm font-medium text-primary">
              <ImageIcon aria-hidden="true" className="size-4" /> View original receipt photo
            </summary>
            <img src={previewUrl} alt="Original receipt"
              className="mt-2 max-h-96 w-full rounded-xl border border-line object-contain" />
          </details>
        )}
        <div className="mt-3">
          <Input
            label="Merchant name"
            value={draft.merchantName}
            onChange={(e) => onMerchant(e.target.value)}
            placeholder="e.g. Warung Nasi Kukus Corner"
            maxLength={80}
          />
        </div>

        <h3 className="mt-4 text-sm font-semibold">Items</h3>
        <div className="mt-2 flex flex-col gap-3">
          {draft.items.map((item) => (
            <ItemRow key={item.id} item={item} errors={validation.itemErrors[item.id]}
              onChange={(patch) => onItem(item.id, patch)}
              onRemove={() => onRemoveItem(item.id)}
              canRemove={draft.items.length > 1} />
          ))}
        </div>
        <Button variant="secondary" className="mt-3" onClick={onAddItem}>
          <Plus aria-hidden="true" className="size-4" /> Add item
        </Button>
      </Card>

      <Card>
        <h3 className="font-semibold">Receipt charges</h3>
        <p className="mt-1 text-xs text-ink-secondary">
          Leave a field empty if it was unreadable — use the "This is 0" control
          only when the receipt actually shows zero.
        </p>
        <div className="mt-3 flex flex-col gap-3">
          <AmountInput label="Subtotal (RM)" value={draft.subtotalSen}
            onChange={(sen) => onAmount('subtotalSen', sen)}
            error={validation.warnings.find(w => w.startsWith('Item lines'))}
            auto={draft.subtotalAuto === true}
            onRestoreAuto={onRestoreSubtotalAuto} />
          <RateChargeControl
            label="Tax" kind="tax"
            subtotalSen={draft.subtotalSen}
            amount={draft.taxSen}
            rateMode={draft.taxRateMode ?? 'manual'}
            rateBp={draft.taxRateBp ?? 0}
            effectiveBp={effectiveBp(draft.subtotalSen, draft.taxSen)}
            aiExtracted={draft.taxRateMode === undefined && draft.taxSen !== null}
            onRate={(bp) => onRate('tax', bp)}
            onAmount={(sen) => onAmount('taxSen', sen)}
            onRestoreAuto={() => onRestoreRateAuto('tax')}
            error={validation.warnings.find(w => w.startsWith('Tax'))}
            maxPercent={10}
            presets={[0, 6, 8]}
          />
          <RateChargeControl
            label="Service charge" kind="service"
            subtotalSen={draft.subtotalSen}
            amount={draft.serviceChargeSen}
            rateMode={draft.serviceRateMode ?? 'manual'}
            rateBp={draft.serviceRateBp ?? 0}
            effectiveBp={effectiveBp(draft.subtotalSen, draft.serviceChargeSen)}
            aiExtracted={draft.serviceRateMode === undefined && draft.serviceChargeSen !== null}
            onRate={(bp) => onRate('service', bp)}
            onAmount={(sen) => onAmount('serviceChargeSen', sen)}
            onRestoreAuto={() => onRestoreRateAuto('service')}
            error={validation.warnings.find(w => w.startsWith('Service'))}
            maxPercent={20}
            presets={[0, 5, 10]}
          />
          <AmountInput label="Discount (RM)" value={draft.discountSen}
            onChange={(sen) => onAmount('discountSen', sen)}
            hint="Stored as a positive number; subtracted from the total." />
          <AmountInput label="Rounding adjustment (RM)" value={draft.roundingAdjustmentSen}
            onChange={(sen) => onAmount('roundingAdjustmentSen', sen)} signed
            hint="Positive or negative — e.g. −0.01 when the receipt rounds down, 0.02 when it rounds up." />
          <AmountInput label="Printed total (RM)" value={draft.totalSen}
            onChange={(sen) => onAmount('totalSen', sen)} />
          {(() => {
            const expected = autoExpectedTotal(draft)
            if (expected === null) {
              return (
                <p className="mt-1 text-xs text-ink-secondary">
                  Expected total appears once every component above is filled in.
                </p>
              )
            }
            const matches = draft.totalSen === expected
            return (
              <div className="mt-1 rounded-xl bg-primary-soft/50 p-3">
                <p className="text-sm">
                  <span className="text-ink-secondary">Expected total: </span>
                  <span className="font-semibold text-primary-dark">{formatMYR(expected)}</span>
                  {draft.totalSen !== null && !matches && (
                    <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-warning">
                      differs from printed
                    </span>
                  )}
                </p>
                {!matches && (
                  <Button size="sm" variant="secondary" className="mt-2"
                    onClick={() => onAmount('totalSen', expected)}
                    aria-label="Use the calculated expected total as the printed total">
                    <Calculator aria-hidden="true" className="size-4" />
                    Use calculated total
                  </Button>
                )}
              </div>
            )
          })()}
        </div>
      </Card>

      <Card>
        <h3 className="font-semibold">Reconciliation</h3>
        <div className="mt-2 flex items-center justify-between py-1">
          <span className="text-sm text-ink-secondary">A. Items vs subtotal</span>
          <StatusBadge tone={validation.subtotalDiffSen === null ? 'neutral'
            : validation.subtotalDiffSen === 0 ? 'success' : 'warning'}
            label={validation.subtotalDiffSen === null ? 'Unknown yet'
              : validation.subtotalDiffSen === 0 ? 'Matches'
              : `Diff ${formatMYR(validation.subtotalDiffSen)}`} />
        </div>
        <div className="flex items-center justify-between py-1">
          <span className="text-sm text-ink-secondary">B. Calculated vs printed total</span>
          <StatusBadge tone={validation.totalDiffSen === null ? 'neutral'
            : validation.totalDiffSen === 0 ? 'success' : 'warning'}
            label={validation.totalDiffSen === null ? 'Unknown yet'
              : validation.totalDiffSen === 0 ? 'Matches'
              : `Diff ${formatMYR(validation.totalDiffSen)}`} />
        </div>
        {validation.calculatedTotalSen !== null && (
          <p className="mt-1 text-sm text-ink-secondary">
            Calculated total: <span className="font-medium text-ink">{formatMYR(validation.calculatedTotalSen)}</span>
          </p>
        )}
        {(() => {
          const UNRESOLVED_RE = /^Unresolved: (.+?) —/
          const unresolved = validation.warnings
            .map((w) => w.match(UNRESOLVED_RE)?.[1]).filter(Boolean)
          const other = validation.warnings.filter((w) => !UNRESOLVED_RE.test(w))
          if (unresolved.length === 0 && other.length === 0) return null
          return (
            <div className="mt-2 rounded-xl bg-amber-50 p-3" role="alert">
              {unresolved.length > 0 && (
                <>
                  <p className="text-sm font-medium text-warning">
                    {unresolved.length} amount{unresolved.length === 1 ? '' : 's'} still
                    empty — fill them in, or use "This is 0" if the receipt shows zero:
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {unresolved.map((label) => (
                      <span key={label}
                        className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-warning">
                        {label}
                      </span>
                    ))}
                  </div>
                </>
              )}
              {other.length > 0 && (
                <ul className="list-disc pl-5 text-sm text-warning space-y-0.5">
                  {other.map((w, i) => <li key={i}>{w}</li>)}
                </ul>
              )}
            </div>
          )
        })()}
      </Card>

      {Array.isArray(draft.unresolvedAdjustments) &&
        draft.unresolvedAdjustments.some((a) => a && a.resolved === false) && (
        <Card>
          <h3 className="font-semibold">Unresolved adjustments</h3>
          <p className="mt-1 text-xs text-ink-secondary">
            These promotion/adjustment lines could not be classified
            automatically. Resolve each one before publishing.
          </p>
          <ul className="mt-2 divide-y divide-line">
            {draft.unresolvedAdjustments
              .filter((a) => a && a.resolved === false)
              .map((adj) => (
                <li key={adj.adjustmentId} className="py-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium">{adj.name}</span>
                    <span className="font-semibold text-warning">
                      −{formatMYR(adj.magnitudeSen)}
                    </span>
                  </div>
                  {adj.candidateItemIds?.length > 0 && (
                    <p className="mt-0.5 text-xs text-ink-secondary">
                      Adjacent to: {adj.candidateItemIds.join(', ')}
                    </p>
                  )}
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {draft.items
                      .filter((i) => adj.candidateItemIds?.includes(i.name))
                      .map((item) => (
                        <button key={item.id} type="button"
                          className="min-h-8 rounded-full border border-primary/40 px-2.5 text-xs font-semibold text-primary hover:bg-primary-soft"
                          onClick={() => onResolveAdjustment(adj.adjustmentId, 'item-level', item.id)}>
                          Apply to {item.name}
                        </button>
                      ))}
                    <button type="button"
                      className="min-h-8 rounded-full border border-primary/40 px-2.5 text-xs font-semibold text-primary hover:bg-primary-soft"
                      onClick={() => onResolveAdjustment(adj.adjustmentId, 'bill-level', null)}
                      aria-label={`Classify ${adj.name} as a bill-level discount`}>
                      Bill-level discount
                    </button>
                    <button type="button"
                      className="min-h-8 rounded-full border border-line px-2.5 text-xs font-semibold text-ink-secondary hover:bg-page"
                      onClick={() => onResolveAdjustment(adj.adjustmentId, 'included', null)}
                      aria-label={`Confirm ${adj.name} is already included in an existing amount`}>
                      Already included
                    </button>
                    <button type="button"
                      className="min-h-8 rounded-full border border-line px-2.5 text-xs font-semibold text-ink-secondary hover:bg-page"
                      onClick={() => onResolveAdjustment(adj.adjustmentId, 'unresolved', null)}
                      aria-label={`Leave ${adj.name} unresolved`}>
                      Leave unresolved
                    </button>
                  </div>
                </li>
              ))}
          </ul>
        </Card>
      )}

      <Card>
        <label className="flex items-start gap-3 text-sm">
          <input type="checkbox" checked={confirmed}
            onChange={(e) => e.target.checked && onConfirm()}
            disabled={validation.status !== 'READY'}
            className="mt-0.5 size-5 rounded border-line text-primary focus:ring-primary" />
          <span>
            I confirm these values match the original receipt photo.
            {confirmed && (
              <span className="ml-1 inline-flex items-center gap-1 font-medium text-success">
                <CheckCircle2 aria-hidden="true" className="size-4" /> Confirmed
              </span>
            )}
          </span>
        </label>
        <Button className="mt-3" size="lg" disabled={validation.status !== 'READY' || !confirmed}
          onClick={onConfirm}>
          <ShieldCheck aria-hidden="true" className="size-4" />
          Confirm receipt for the room
        </Button>
        {confirmed && validation.status === 'READY' && (
          <div className="mt-4 rounded-xl bg-primary-soft p-3">
            <p className="text-sm font-medium text-primary-dark">
              Ready to publish. Publication makes this receipt visible to every
              room participant and cannot be freely undone.
            </p>
            <Button className="mt-2" size="lg" onClick={onPublish} disabled={publishing}
              aria-label="Publish receipt to the room">
              {publishing ? 'Publishing…' : 'Publish receipt to the room'}
            </Button>
            <p className="mt-2 text-xs text-ink-secondary">
              {publishing
                ? 'Publishing — do not close this page.'
                : 'This persists the receipt server-side for all participants.'}
            </p>
          </div>
        )}
        <p className="mt-2 text-xs text-ink-secondary">
          Any edit resets the confirmation.
        </p>
      </Card>
    </div>
  )
}
