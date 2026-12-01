import { useMemo, useState } from 'react'
import { CheckCircle2, Circle } from 'lucide-react'
import Button from '../components/common/Button'
import Card from '../components/common/Card'
import { useRoom } from '../hooks/useRoom'
import { sampleReceiptItems } from '../mocks/sampleReceipt'
import { formatMYR } from '../utils/currency'
import { USE_MOCK_DATA } from '../utils/constants'

/**
 * SplitPage — participants claim items and see their estimated share.
 * MOCK DEMO: toggling items updates a simple local preview of "my items".
 * The exact split calculator (proportional charges, largest-remainder)
 * is built in Phase 5 — the estimate shown here is deliberately simple.
 */
function SplitPage() {
  const { me, isMock } = useRoom()
  // Local demo state: which item ids "I" have claimed.
  const [claimedIds, setClaimedIds] = useState(['item-mock-1'])

  const myTotal = useMemo(
    () =>
      sampleReceiptItems
        .filter((item) => claimedIds.includes(item.id))
        .reduce((sum, item) => sum + item.lineTotalSen, 0),
    [claimedIds],
  )

  function toggleClaim(itemId) {
    setClaimedIds((current) =>
      current.includes(itemId)
        ? current.filter((id) => id !== itemId)
        : [...current, itemId],
    )
  }

  if (!isMock) {
    return (
      <Card>
        <h2 className="font-semibold">Item selection</h2>
        <p className="mt-1 text-sm text-warning">
          Item claiming opens once the leader publishes a receipt (Phase 4/5) —
          not available in the live backend yet.
        </p>
      </Card>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <Card className="sticky top-2 z-10">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-semibold">My estimated share</h2>
            <p className="text-xs text-ink-secondary">
              Preview only — service charge added at confirmation.
            </p>
          </div>
          <span className="text-xl font-bold text-primary">{formatMYR(myTotal)}</span>
        </div>
      </Card>

      <Card>
        <h2 className="font-semibold">Claim your items</h2>
        <p className="mt-1 text-sm text-ink-secondary">
          Tap everything you consumed. Shared items can be split between several people.
        </p>
        <ul className="mt-3 divide-y divide-line">
          {sampleReceiptItems.map((item) => {
            const claimed = claimedIds.includes(item.id)
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => toggleClaim(item.id)}
                  aria-pressed={claimed}
                  className="flex w-full items-center justify-between gap-3 py-3 text-left"
                >
                  <span className="flex items-center gap-2.5">
                    {claimed ? (
                      <CheckCircle2 aria-hidden="true" className="size-5 text-primary" />
                    ) : (
                      <Circle aria-hidden="true" className="size-5 text-line" />
                    )}
                    <span className={`font-medium ${claimed ? 'text-ink' : 'text-ink-secondary'}`}>
                      {item.name} <span className="text-ink-secondary">×{item.quantity}</span>
                    </span>
                  </span>
                  <span className="font-medium">{formatMYR(item.lineTotalSen)}</span>
                </button>
              </li>
            )
          })}
        </ul>
        {USE_MOCK_DATA && (
          <p className="mt-3 text-xs text-ink-secondary">
            Mock demo — selections are saved locally in your browser only, not to the room.
          </p>
        )}
      </Card>

      <Button size="lg" loading={false}>
        Confirm my selections ({me?.nickname ?? 'you'})
      </Button>
    </div>
  )
}

export default SplitPage
