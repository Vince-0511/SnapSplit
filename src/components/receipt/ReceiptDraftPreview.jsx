import { TriangleAlert, Calculator } from 'lucide-react'
import Card from '../common/Card'
import StatusBadge from '../common/StatusBadge'
import { formatMYR } from '../../utils/currency'

/**
 * ReceiptDraftPreview — displays the AI-extracted draft for leader review.
 * Null values show "Needs review" (never RM 0.00); warnings are surfaced
 * prominently; reconciliation (printed vs calculated) is shown separately
 * from item-level issues.
 */
function DraftAmount({ label, value }) {
  const display = value === null ? 'Needs review' : formatMYR(value)
  return (
    <div className="flex items-center justify-between py-1">
      <span className="text-sm text-ink-secondary">{label}</span>
      <span className={`text-sm font-medium ${value === null ? 'text-warning' : ''}`}>
        {display}
      </span>
    </div>
  )
}

export default function ReceiptDraftPreview({ draft, calculatedTotalSen }) {
  const totalMatch =
    draft.totalSen !== null &&
    calculatedTotalSen !== null &&
    draft.totalSen === calculatedTotalSen

  return (
    <Card>
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">Extracted draft</h2>
        <StatusBadge tone="info" label="Not saved yet" />
      </div>
      <p className="mt-1 text-sm text-ink-secondary">
        Merchant: <span className={draft.merchantName ? 'font-medium text-ink' : 'text-warning'}>
          {draft.merchantName ?? 'Needs review'}
        </span>
      </p>

      {draft.warnings.length > 0 && (
        <div className="mt-3 rounded-xl bg-amber-50 border border-warning/30 p-3">
          <p className="flex items-center gap-1.5 text-sm font-medium text-warning">
            <TriangleAlert aria-hidden="true" className="size-4" />
            Review needed ({draft.warnings.length})
          </p>
          <ul className="mt-1.5 list-disc pl-5 text-sm text-warning space-y-0.5">
            {draft.warnings.map((warning, i) => (
              <li key={i}>{warning}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-3 overflow-hidden rounded-xl border border-line">
        <table className="w-full text-sm">
          <tbody className="divide-y divide-line">
            {draft.items.map((item, i) => (
              <tr key={i}>
                <td className="px-3 py-2">
                  <span className="font-medium">{item.name}</span>
                  <span className="text-ink-secondary"> ×{item.quantity ?? '?'}</span>
                </td>
                <td className="px-3 py-2 text-right text-ink-secondary text-xs">
                  {item.unitPriceSen === null ? 'Unit: needs review' : formatMYR(item.unitPriceSen) + '/unit'}
                </td>
                <td className="px-3 py-2 text-right font-medium">
                  {item.lineTotalSen === null
                    ? <span className="text-warning text-xs">Needs review</span>
                    : formatMYR(item.lineTotalSen)}
                </td>
              </tr>
            ))}
            {draft.items.length === 0 && (
              <tr><td className="px-3 py-3 text-ink-secondary" colSpan={3}>
                No items extracted — enter them manually in Phase 4C.
              </td></tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="mt-3">
        <DraftAmount label="Subtotal" value={draft.subtotalSen} />
        <DraftAmount label="Tax" value={draft.taxSen} />
        <DraftAmount label="Service charge" value={draft.serviceChargeSen} />
        <DraftAmount label="Discount (subtracted)" value={draft.discountSen} />
        <DraftAmount label="Rounding adjustment" value={draft.roundingAdjustmentSen} signed />
        <div className="flex items-center justify-between border-t border-line py-2">
          <span className="font-semibold">Printed total</span>
          <span className={`font-bold ${draft.totalSen === null ? 'text-warning' : ''}`}>
            {draft.totalSen === null ? 'Needs review' : formatMYR(draft.totalSen)}
          </span>
        </div>
        <div className="flex items-center justify-between py-1">
          <span className="flex items-center gap-1.5 text-sm text-ink-secondary">
            <Calculator aria-hidden="true" className="size-3.5" />
            Calculated total
          </span>
          <span className={`text-sm font-medium ${calculatedTotalSen === null ? 'text-warning' : 'text-success'}`}>
            {calculatedTotalSen === null ? 'Needs review' : formatMYR(calculatedTotalSen)}
          </span>
        </div>
      </div>

      <div className="mt-3 rounded-xl bg-page p-3 text-sm">
        {totalMatch ? (
          <p className="text-success font-medium">
            ✓ Printed total matches the calculated total. Still review each item —
            a matching total does not guarantee every line was read correctly.
          </p>
        ) : (
          <p className="text-ink-secondary">
            {calculatedTotalSen === null
              ? 'A calculated total needs all amounts filled in — complete the "Needs review" fields during editing (Phase 4C).'
              : 'Printed and calculated totals differ — please correct the amounts during editing (Phase 4C).'}
          </p>
        )}
      </div>

      <p className="mt-3 text-xs text-ink-secondary">
        Manual editing and publishing arrive in Phase 4C/4D — this draft is not
        saved yet and will be lost if you leave this page.
      </p>
    </Card>
  )
}
