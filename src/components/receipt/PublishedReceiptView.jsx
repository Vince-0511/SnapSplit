import { CheckCircle2, Users } from 'lucide-react'
import Card from '../common/Card'
import StatusBadge from '../common/StatusBadge'
import { formatMYR } from '../../utils/currency'

/**
 * PublishedReceiptView — the authoritative server-persisted receipt shown
 * to the leader and all room members. Read-only; item claiming is Phase 5.
 */
export default function PublishedReceiptView({ receipt, isLeader }) {
  // C09: monetary values from the server are integers; render '—' for any
  // unexpected non-integer (never fabricate RM 0.00 from undefined).
  const money = (sen) => (Number.isInteger(sen) ? formatMYR(sen) : '—')
  const row = (label, value, warn = false) => (
    <div className="flex items-center justify-between py-1">
      <span className="text-sm text-ink-secondary">{label}</span>
      <span className={`text-sm font-medium ${warn ? 'text-warning' : ''}`}>{value}</span>
    </div>
  )
  return (
    <Card>
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">Published receipt</h2>
        <StatusBadge tone="success" label="Published" />
      </div>
      {isLeader && (
        <p className="mt-1 flex items-center gap-1.5 text-sm text-success">
          <CheckCircle2 aria-hidden="true" className="size-4" />
          Participants can now see this receipt and claim items (Phase 5).
        </p>
      )}
      {!isLeader && (
        <p className="mt-1 flex items-center gap-1.5 text-sm text-primary">
          <Users aria-hidden="true" className="size-4" />
          The leader published this receipt — claim your items in Phase 5.
        </p>
      )}

      <p className="mt-3 text-sm">
        Merchant: <span className="font-medium">{receipt.merchantName ?? '—'}</span>
      </p>

      <div className="mt-2 overflow-hidden rounded-xl border border-line">
        <table className="w-full text-sm">
          <tbody className="divide-y divide-line">
            {receipt.items.map((item) => (
              <tr key={item.id}>
                <td className="px-3 py-2">
                  <span className="font-medium">{item.name}</span>
                  <span className="text-ink-secondary"> ×{item.quantity}</span>
                </td>
                <td className="px-3 py-2 text-right text-xs text-ink-secondary">
                  {money(item.unitPriceSen)}/unit
                </td>
                <td className="px-3 py-2 text-right font-medium">{money(item.lineTotalSen)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-3">
        {row('Subtotal', formatMYR(receipt.subtotalSen))}
        {row('Tax', formatMYR(receipt.taxSen))}
        {row('Service charge', formatMYR(receipt.serviceChargeSen))}
        {row('Discount', formatMYR(receipt.discountSen))}
        {row('Rounding adjustment', formatMYR(receipt.roundingAdjustmentSen))}
        <div className="flex items-center justify-between border-t border-line py-2">
          <span className="font-semibold">Total</span>
          <span className="font-bold">{money(receipt.totalSen)}</span>
        </div>
      </div>
    </Card>
  )
}
