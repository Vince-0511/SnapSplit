import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CheckCircle2, Hand, RefreshCw, Share2, Users, X } from 'lucide-react'
import Button from '../components/common/Button'
import Card from '../components/common/Card'
import LoadingSpinner from '../components/common/LoadingSpinner'
import StatusBadge from '../components/common/StatusBadge'
import { useRoom } from '../hooks/useRoom'
import { getPublishedReceipt, getPublishedReceiptItems } from '../services/receiptService'
import {
  claimItem, getAllocations, getItemPortions, joinShare, releaseShare, shareItem,
} from '../services/allocationService'
import { formatMYR } from '../utils/currency'
import { USE_MOCK_DATA } from '../utils/constants'

/**
 * SplitPage — live item claiming (Phase 5A).
 *
 * Scenarios: A) individual claims (claim_item), B) multiple quantities
 * (same RPC), C) shared portions (share_item + join_share, equal sharing).
 * Financial: lineTotalSen is authoritative; the personal subtotal estimate
 * allocates line totals with exact integer division + remainder
 * distribution. Labelled as an estimate excluding receipt-level adjustments.
 */

/** Allocate totalSen among count equal shares; remainder sen to the first. */
function allocateEqual(totalSen, count) {
  if (count <= 0) return []
  const base = Math.floor(totalSen / count)
  const remainder = totalSen - base * count
  return Array.from({ length: count }, (_, i) => base + (i < remainder ? 1 : 0))
}

function SplitPage() {
  const { room, participants, me, isMock } = useRoom()
  const [receipt, setReceipt] = useState(null)
  const [allocations, setAllocations] = useState([])
  const [portions, setPortions] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [pending, setPending] = useState(false)
  const seq = useRef(0)
  const inFlight = useRef(false)

  const load = useCallback(async () => {
    const roomId = room?.id
    if (USE_MOCK_DATA || !roomId) return
    if (inFlight.current) return
    const mySeq = ++seq.current
    inFlight.current = true
    try {
      const rcpt = await getPublishedReceipt(roomId)
      if (mySeq !== seq.current) return
      if (!rcpt) {
        setReceipt(null)
        return
      }
      const [items, allocs, ports] = await Promise.all([
        getPublishedReceiptItems(rcpt.receiptId),
        getAllocations(room.id),
        getItemPortions(room.id),
      ])
      if (mySeq !== seq.current) return
      setReceipt({ ...rcpt, items })
      setAllocations(allocs ?? [])
      setPortions(ports ?? [])
      setError(null)
    } catch (err) {
      if (mySeq === seq.current) setError(err.message)
    } finally {
      inFlight.current = false
      setLoading(false)
    }
  }, [room])

  useEffect(() => {
    // Deferred a tick — avoids synchronous setState in the effect body.
    const t = setTimeout(load, 0)
    // C08-style bounded polling — claims sync between participants.
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') load()
    }, 4000)
    return () => {
      clearTimeout(t)
      clearInterval(interval)
    }
  }, [load])

  /** Run a claiming mutation with pending state, then refresh. */
  async function runMutation(fn) {
    if (pending) return // duplicate submission prevention
    setPending(true)
    setError(null)
    try {
      await fn()
      await load()
    } catch (err) {
      setError(err.message)
    } finally {
      setPending(false)
    }
  }

  /** Per-item claim state derived from allocations + portions. */
  const itemState = useMemo(() => {
    const portionById = Object.fromEntries(portions.map((p) => [p.id, p]))
    const byItem = {}
    for (const a of allocations) {
      const portion = portionById[a.portion_id]
      if (!portion) continue
      const itemId = portion.receipt_item_id
      byItem[itemId] ??= { claims: [] }
      byItem[itemId].claims.push({
        participantId: a.participant_id,
        portionId: a.portion_id,
        shareWeight: a.share_weight,
        portionQuantity: portion.quantity,
        isShared: portion.is_shared,
      })
    }
    return byItem
  }, [allocations, portions])

  function itemClaimSummary(itemId, item) {
    const claims = itemState[itemId]?.claims ?? []
    const wholeClaimed = claims
      .filter((c) => !c.isShared)
      .reduce((sum, c) => sum + c.portionQuantity, 0)
    let sharedUnits = 0
    const sharersByPortion = []
    const sharedPortions = portions.filter(
      (p) => p.receipt_item_id === itemId && p.is_shared,
    )
    for (const portion of sharedPortions) {
      const members = claims.filter((c) => c.portionId === portion.id)
      sharedUnits += portion.quantity
      sharersByPortion.push({
        portionId: portion.id,
        memberCount: members.length,
        myClaim: members.some((c) => c.participantId === me?.id),
      })
    }
    return {
      wholeClaimed,
      sharedUnits,
      claimedTotal: wholeClaimed + sharedUnits,
      remaining: item.quantity - wholeClaimed - sharedUnits,
      claims,
      sharersByPortion,
    }
  }

  const items = receipt?.items ?? []

  /** My personal food subtotal estimate (exact integer sen distribution). */
  const mySubtotalSen = useMemo(() => {
    let total = 0
    for (const item of items) {
      const claims = itemState[item.id]?.claims ?? []
      for (const claim of claims) {
        if (claim.participantId !== me?.id) continue
        if (!claim.isShared) {
          // Whole units: allocate the authoritative line total across all
          // units (largest-remainder style: first units absorb remainder).
          const shares = allocateEqual(item.lineTotalSen, item.quantity)
          total += shares.slice(0, claim.portionQuantity).reduce((a, b) => a + b, 0)
        } else {
          // Shared portion: portion's cost by quantity ratio, split by weight.
          const portion = portions.find((p) => p.id === claim.portionId)
          if (!portion) continue
          const members = claims.filter((c) => c.portionId === claim.portionId)
          const totalWeight = members.reduce((s, m) => s + m.shareWeight, 0)
          const portionCost = Math.floor(
            (item.lineTotalSen * portion.quantity) / item.quantity,
          )
          total += Math.floor((portionCost * claim.shareWeight) / totalWeight)
        }
      }
    }
    return total
  }, [items, itemState, portions, me?.id])

  if (loading) {
    return <LoadingSpinner label="Loading the split…" />
  }

  if (!receipt) {
    return (
      <Card>
        <h2 className="font-semibold">Split</h2>
        <p className="mt-1 text-sm text-ink-secondary">
          No receipt has been published yet. Claim items once the leader
          publishes it on the Receipt tab.
        </p>
      </Card>
    )
  }

  if (['LOCKED', 'SETTLING', 'COMPLETED'].includes(room?.status)) {
    return (
      <Card>
        <h2 className="font-semibold">Split</h2>
        <p className="mt-1 text-sm text-ink-secondary">
          The bill is locked — item claims are closed.
        </p>
      </Card>
    )
  }

  const claimedItemsCount = items.filter(
    (item) => (itemState[item.id]?.claims ?? []).length > 0,
  ).length

  return (
    <div className="flex flex-col gap-4">
      <Card className="sticky top-2 z-10">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-semibold">
              {claimedItemsCount}/{items.length} items claimed
            </h2>
            <p className="text-xs text-ink-secondary">
              {participants.length} participants · claims sync automatically
            </p>
          </div>
          <button type="button" onClick={load} aria-label="Refresh claims"
            className="inline-flex size-11 items-center justify-center rounded-xl text-primary hover:bg-primary-soft">
            <RefreshCw aria-hidden="true" className="size-5" />
          </button>
        </div>
        <div className="mt-3 flex items-center justify-between border-t border-line pt-3">
          <span className="flex items-center gap-1.5 text-sm text-ink-secondary">
            <Hand aria-hidden="true" className="size-4" /> My food subtotal
          </span>
          <span className="text-lg font-bold text-primary">{formatMYR(mySubtotalSen)}</span>
        </div>
        <p className="text-xs text-ink-secondary">
          Estimate only — excludes receipt-level charges and discounts (final
          amounts calculated when the bill is locked).
        </p>
      </Card>

      {error && (
        <Card className="border border-error/30 bg-red-50">
          <p role="alert" className="text-sm text-error">{error}</p>
        </Card>
      )}

      {items.map((item) => {
        const summary = itemClaimSummary(item.id, item)
        const myClaim = summary.claims.find((c) => c.participantId === me?.id)
        const isFullyClaimed = summary.remaining <= 0
        const sharers = summary.sharersByPortion.filter((s) => s.memberCount > 0)
        const joinable = sharers.filter((s) => !s.myClaim)
        return (
          <Card key={item.id}>
            <div className="flex items-start justify-between">
              <div>
                <h3 className="font-semibold">{item.name}</h3>
                <p className="text-sm text-ink-secondary">
                  ×{item.quantity} · {formatMYR(item.lineTotalSen)}
                </p>
              </div>
              <div className="flex flex-col items-end gap-1">
                {sharers.length > 0 && (
                  <span className="inline-flex items-center gap-1 text-xs text-primary">
                    <Share2 aria-hidden="true" className="size-3.5" /> Shared
                  </span>
                )}
                {isFullyClaimed && <StatusBadge tone="success" label="Fully claimed" />}
              </div>
            </div>

            {summary.claims.length > 0 && (
              <p className="mt-2 flex items-center gap-1.5 text-xs text-ink-secondary">
                <Users aria-hidden="true" className="size-3.5" />
                {summary.claims.map((c) => {
                  const p = participants.find((x) => x.id === c.participantId)
                  return p?.nickname ?? 'Someone'
                }).join(', ')}
              </p>
            )}

            {myClaim && (
              <Button variant="ghost" className="mt-2" disabled={pending}
                onClick={() => runMutation(() => releaseShare(room.id, myClaim.portionId))}>
                <X aria-hidden="true" className="size-4" /> Remove my claim
              </Button>
            )}

            {!myClaim && !isFullyClaimed && summary.remaining > 0 && (
              <div className="mt-3 flex flex-wrap gap-2">
                <Button disabled={pending}
                  onClick={() => runMutation(() => claimItem(room.id, item.id, 1))}>
                  <CheckCircle2 aria-hidden="true" className="size-4" />
                  Claim {summary.remaining === 1 ? 'it' : 'one'}
                </Button>
                {summary.remaining > 1 && (
                  <Button variant="secondary" disabled={pending}
                    onClick={() => runMutation(() => claimItem(room.id, item.id, summary.remaining))}>
                    Claim all {summary.remaining}
                  </Button>
                )}
                <Button variant="ghost" disabled={pending}
                  onClick={() => runMutation(() => shareItem(room.id, item.id, summary.remaining))}>
                  <Share2 aria-hidden="true" className="size-4" /> Share with others
                </Button>
              </div>
            )}

            {joinable.map((s) => (
              <Button key={s.portionId} variant="secondary" className="mt-2" disabled={pending}
                onClick={() => runMutation(() => joinShare(room.id, s.portionId, 1))}>
                <Hand aria-hidden="true" className="size-4" />
                Join shared portion ({s.memberCount} {s.memberCount === 1 ? 'person' : 'people'})
              </Button>
            ))}

            {myClaim?.isShared && (
              <p className="mt-1 text-xs text-ink-secondary">
                You're sharing this item — the cost is split equally between sharers.
              </p>
            )}
            {isFullyClaimed && !myClaim && (
              <p className="mt-2 text-xs text-ink-secondary">Fully claimed by others.</p>
            )}
          </Card>
        )
      })}

      {isMock && (
        <p className="text-center text-xs text-ink-secondary">
          Mock mode — claims are sample data only.
        </p>
      )}
    </div>
  )
}

export default SplitPage
