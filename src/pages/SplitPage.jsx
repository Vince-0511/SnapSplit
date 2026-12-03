import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  CheckCircle2, Hand, Lock, LockOpen, RefreshCw, Share2, Users, X,
} from 'lucide-react'
import Button from '../components/common/Button'
import Card from '../components/common/Card'
import NextStepCard from '../components/common/NextStepCard'
import Modal from '../components/common/Modal'
import LoadingSpinner from '../components/common/LoadingSpinner'
import StatusBadge from '../components/common/StatusBadge'
import { useRoom } from '../hooks/useRoom'
import { getPublishedReceipt, getPublishedReceiptItems } from '../services/receiptService'
import {
  claimItem, confirmAllocations, getAllocations, getItemPortions,
  joinShare, releaseShare, shareItem,
} from '../services/allocationService'
import { formatMYR } from '../utils/currency'
import { USE_MOCK_DATA } from '../utils/constants'

/**
 * SplitPage — live item claiming + financial breakdown + confirmation +
 * bill locking (Phase 5B). All amounts in integer sen; the authoritative
 * lineTotalSen is used (not qty × unitPrice). Adjustments distributed
 * proportionally with integer division + remainder.
 */

function allocateEqual(totalSen, count) {
  if (count <= 0) return []
  const base = Math.floor(totalSen / count)
  const remainder = totalSen - base * count
  return Array.from({ length: count }, (_, i) => base + (i < remainder ? 1 : 0))
}

function SplitPage() {
  const { room, participants, me, isLeader, isMock } = useRoom()
  const navigate = useNavigate()
  const [receipt, setReceipt] = useState(null)
  const [allocations, setAllocations] = useState([])
  const [portions, setPortions] = useState([])
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(!USE_MOCK_DATA)
  const [pending, setPending] = useState(false)
  const [lockDialogOpen, setLockDialogOpen] = useState(false)
  const seq = useRef(0)
  const inFlight = useRef(false)

  const isLocked = ['LOCKED', 'SETTLING', 'COMPLETED'].includes(room?.status)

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
        getAllocations(roomId),
        getItemPortions(roomId),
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
    const t = setTimeout(load, 0)
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') load()
    }, 4000)
    return () => { clearTimeout(t); clearInterval(interval) }
  }, [load])

  async function runMutation(fn) {
    if (pending || isLocked) return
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

  const foodSubtotals = useMemo(() => {
    const result = {}
    for (const item of receipt?.items ?? []) {
      const claims = itemState[item.id]?.claims ?? []
      for (const claim of claims) {
        result[claim.participantId] ??= { sen: 0, items: {} }
        let share
        if (!claim.isShared) {
          const shares = allocateEqual(item.lineTotalSen, item.quantity)
          share = shares.slice(0, claim.portionQuantity).reduce((a, b) => a + b, 0)
        } else {
          const members = claims.filter((c) => c.portionId === claim.portionId)
          const totalWeight = members.reduce((s, m) => s + m.shareWeight, 0)
          const portionCost = Math.floor(
            (item.lineTotalSen * claim.portionQuantity) / item.quantity,
          )
          share = Math.floor((portionCost * claim.shareWeight) / totalWeight)
        }
        result[claim.participantId].sen += share
        result[claim.participantId].items[item.id] = share
      }
    }
    return result
  }, [receipt, itemState])

  const allocationProgress = useMemo(() => {
    const items = receipt?.items ?? []
    let fullyAllocated = 0
    let totalUnits = 0
    let allocatedUnits = 0
    for (const item of items) {
      totalUnits += item.quantity
      const claims = itemState[item.id]?.claims ?? []
      const wholeClaimed = claims.filter((c) => !c.isShared)
        .reduce((sum, c) => sum + c.portionQuantity, 0)
      const sharedUnits = portions.filter(
        (p) => p.receipt_item_id === item.id && p.is_shared,
      ).reduce((sum, p) => sum + p.quantity, 0)
      allocatedUnits += wholeClaimed + sharedUnits
      if (wholeClaimed + sharedUnits >= item.quantity) fullyAllocated += 1
    }
    return {
      fullyAllocated, totalItems: items.length, totalUnits, allocatedUnits,
      isFullyAllocated: totalUnits > 0 && allocatedUnits >= totalUnits,
      isPartiallyAllocated: allocatedUnits > 0 && allocatedUnits < totalUnits,
    }
  }, [receipt, itemState, portions])

  const adjustmentBreakdown = useMemo(() => {
    const result = {}
    for (const pid of Object.keys(foodSubtotals)) {
      result[pid] = { tax: 0, service: 0, discount: 0, rounding: 0, total: 0, finalShare: 0 }
    }
    // Phase 9B.3 (BUG-001 fix): allocate adjustments proportionally against
    // the FULL receipt subtotal — the same basis lock_bill uses at lock time —
    // not against the currently claimed food. Claiming part of the receipt
    // therefore shows a realistic estimate immediately (claimed food share ×
    // full-receipt adjustment), and the remaining adjustments stay attributable
    // to unclaimed items until those are claimed.
    const fullSubtotal = receipt?.subtotalSen ?? 0
    if (!receipt || fullSubtotal === 0) return result

    const fullyAllocated = allocationProgress.isFullyAllocated

    // Allocate one adjustment component proportionally to the FULL receipt
    // subtotal (the same basis lock_bill uses):
    //  - Partial allocation (BUG-001 fix): nearest-sen per participant; the
    //    residue belongs to unclaimed food and is NOT distributed.
    //  - Full allocation: deterministic floor + largest-remainder with
    //    participant-ID tie-break — the exact lock_bill-compatible algorithm,
    //    so the preview reconciles exactly to the receipt total and matches
    //    the authoritative locked values.
    const allocate = (amount) => {
      const pids = Object.keys(foodSubtotals).sort()
      const shares = {}
      let allocated = 0
      const fracs = []
      for (const pid of pids) {
        const food = foodSubtotals[pid].sen
        const exact = (amount * food) / fullSubtotal
        if (fullyAllocated) {
          shares[pid] = Math.floor(exact)
          fracs.push({ pid, frac: exact - shares[pid] })
          allocated += shares[pid]
        } else {
          shares[pid] = Math.round(exact)
        }
      }
      if (fullyAllocated) {
        let leftover = amount - allocated
        fracs.sort((a, b) => b.frac - a.frac || (a.pid < b.pid ? -1 : a.pid > b.pid ? 1 : 0))
        for (const { pid } of fracs) {
          if (leftover <= 0) break
          shares[pid] += 1
          leftover -= 1
        }
        for (const pid of pids) {
          if (leftover <= 0) break
          shares[pid] += 1
          leftover -= 1
        }
      }
      return shares
    }

    // Each component is allocated independently; discount is stored positive
    // and subtracted later, matching the server.
    const taxShares = allocate(receipt.taxSen ?? 0)
    const serviceShares = allocate(receipt.serviceChargeSen ?? 0)
    const discountShares = allocate(receipt.discountSen ?? 0)
    const roundingShares = allocate(receipt.roundingAdjustmentSen ?? 0)
    for (const pid of Object.keys(result)) {
      result[pid] = {
        tax: taxShares[pid] ?? 0,
        service: serviceShares[pid] ?? 0,
        discount: discountShares[pid] ?? 0,
        rounding: roundingShares[pid] ?? 0,
        total: 0,
        finalShare: 0,
      }
      result[pid].total = result[pid].tax + result[pid].service
        - result[pid].discount + result[pid].rounding
      result[pid].finalShare = foodSubtotals[pid].sen + result[pid].total
    }
    return result
  }, [foodSubtotals, receipt, allocationProgress.isFullyAllocated])



  const mySubtotalSen = foodSubtotals[me?.id ?? '']?.sen ?? 0
  // Phase 9B.3: inferred effective percentages of the receipt-level charges
  // (display-only, clearly not confirmed statutory rates).
  const effectivePercent = (amountSen) => {
    const subtotal = receipt?.subtotalSen ?? 0
    if (subtotal <= 0 || amountSen === null || amountSen === undefined) return null
    const pct = (amountSen * 100) / subtotal
    return (pct % 1 === 0 ? pct.toFixed(0) : pct.toFixed(1)) + '%'
  }
  const effectiveTaxPercent = effectivePercent(receipt?.taxSen)
  const effectiveServicePercent = effectivePercent(receipt?.serviceChargeSen)
  const myAdj = adjustmentBreakdown[me?.id ?? ''] ?? { tax: 0, service: 0, discount: 0, rounding: 0, total: 0, finalShare: 0 }
  const items = receipt?.items ?? []
  const claimedItemsCount = items.filter(
    (item) => (itemState[item.id]?.claims ?? []).length > 0,
  ).length
  const allMembersConfirmed = participants
    .filter((p) => p.role === 'MEMBER')
    .every((p) => p.confirmed)
  const canLock = isLeader && allocationProgress.isFullyAllocated && allMembersConfirmed && !isLocked
  const lockBlockReason = allocationProgress.isPartiallyAllocated
    ? 'Not all items are fully allocated yet — claims still open.'
    : !allMembersConfirmed
      ? 'Not all members have confirmed their shares yet.'
      : null

  if (loading) {
    return <LoadingSpinner label="Loading the split…" />
  }

  if (!receipt) {
    return (
      <NextStepCard
        title="Waiting for the receipt"
        description={isLeader
          ? 'Publish the receipt on the Receipt tab and everyone can start claiming items here.'
          : 'The leader has not published a receipt yet. Once it is published, claim your items here.'}
        actionLabel="Go to Receipt"
        onAction={() => { window.location.href = `${window.location.pathname.replace('/split', '')}/receipt` }}
      />
    )
  }

  if (isLocked) {
    const myLocked = participants.find((p) => p.id === me?.id)
    const expectedCollection = participants
      .filter((p) => p.role !== 'LEADER')
      .reduce((sum, p) => sum + (p.final_payable_sen ?? 0), 0)
    return (
      <div className="flex flex-col gap-4">
        <Card>
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">Bill locked</h2>
            <StatusBadge tone="success" label="Locked" />
          </div>
          <p className="mt-1 text-sm text-ink-secondary">
            These amounts are final and cannot be changed.
          </p>
        </Card>
        {myLocked && myLocked.role === 'LEADER' ? (
          <Card className="border border-primary/30 bg-primary-soft/40">
            <p className="text-sm text-ink-secondary">You paid the bill — nothing to pay yourself.</p>
            <p className="mt-1 text-sm">
              Expected collection from members:
              <span className="ml-1 text-xl font-bold text-primary">
                {formatMYR(expectedCollection)}
              </span>
            </p>
            <p className="mt-1 text-xs text-ink-secondary">
              Your own consumption share ({formatMYR(myLocked.final_share_sen ?? 0)}) is already covered.
            </p>
          </Card>
        ) : myLocked && (myLocked.final_payable_sen ?? 0) === 0 ? (
          <Card className="border border-primary/30 bg-primary-soft/40">
            <p className="text-sm font-medium text-primary-dark">No payment required</p>
            <p className="mt-1 text-sm text-ink-secondary">
              Your share is RM 0.00 — nothing to pay.
            </p>
          </Card>
        ) : myLocked ? (
          <Card className="border border-primary/30 bg-primary-soft/40">
            <p className="text-sm text-ink-secondary">You owe the leader</p>
            <p className="mt-1 text-3xl font-bold text-primary">
              {formatMYR(myLocked.final_payable_sen ?? 0)}
            </p>
          </Card>
        ) : null}
        {participants.map((p) => {
          const food = foodSubtotals[p.id]?.sen ?? 0
          const adj = adjustmentBreakdown[p.id] ?? {}
          const isMe = p.id === me?.id
          return (
            <Card key={p.id}>
              <div className="flex items-center justify-between">
                <h3 className="font-semibold">
                  {p.nickname} {isMe && '(you)'}
                </h3>
                <StatusBadge tone={p.role === 'LEADER' ? 'info' : 'neutral'}
                  label={p.role === 'LEADER' ? 'Leader' : 'Member'} />
              </div>
              <dl className="mt-2 space-y-1 text-sm">
                <div className="flex justify-between"><dt className="text-ink-secondary">Food subtotal</dt><dd>{formatMYR(food)}</dd></div>
                <div className="flex justify-between"><dt className="text-ink-secondary">Tax</dt><dd>{formatMYR(adj.tax ?? 0)}</dd></div>
                <div className="flex justify-between"><dt className="text-ink-secondary">Service charge</dt><dd>{formatMYR(adj.service ?? 0)}</dd></div>
                <div className="flex justify-between"><dt className="text-ink-secondary">Discount</dt><dd>-{formatMYR(adj.discount ?? 0)}</dd></div>
                <div className="flex justify-between"><dt className="text-ink-secondary">Rounding</dt><dd>{formatMYR(adj.rounding ?? 0)}</dd></div>
                <div className="flex justify-between border-t border-line pt-1 font-semibold">
                  <dt>Final share</dt><dd>{formatMYR(p.final_share_sen ?? adj.finalShare ?? 0)}</dd>
                </div>
                {p.role !== 'LEADER' && (
                  <div className="flex justify-between font-semibold text-primary">
                    <dt>Payable to leader</dt><dd>{formatMYR(p.final_payable_sen ?? 0)}</dd>
                  </div>
                )}
              </dl>
            </Card>
          )
        })}
        <Card>
          <div className="flex items-center justify-between py-1">
            <span className="font-semibold">Total restaurant bill</span>
            <span className="font-bold">{formatMYR(receipt.totalSen)}</span>
          </div>
          <div className="flex items-center justify-between py-1">
            <span className="text-sm text-ink-secondary">Leader receives</span>
            <span className="font-medium">
              {formatMYR(participants
                .filter((p) => p.role !== 'LEADER')
                .reduce((sum, p) => sum + (p.final_payable_sen ?? 0), 0))}
            </span>
          </div>
        </Card>
        <Button size="lg" onClick={() => {
          navigate(`/room/${room.code}/payment`)
        }}>
          Proceed to payment
        </Button>

      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <Card className="sticky top-2 z-10">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-semibold">My share</h2>
            <p className="text-xs text-ink-secondary">
              {claimedItemsCount}/{items.length} items claimed · {participants.length} participants
            </p>
          </div>
          <div className="text-right">
            <span className="text-lg font-bold text-primary">{formatMYR(myAdj.finalShare)}</span>
            <p className="text-xs text-ink-secondary">estimated final share</p>
          </div>
          <button type="button" onClick={load} aria-label="Refresh claims"
            className="inline-flex size-9 items-center justify-center rounded-xl text-primary hover:bg-primary-soft">
            <RefreshCw aria-hidden="true" className="size-4" />
          </button>
        </div>
        {mySubtotalSen > 0 && (
          <details className="mt-2">
            <summary className="cursor-pointer text-xs font-medium text-primary">
              View breakdown
            </summary>
            <dl className="mt-1 space-y-0.5 text-sm">
              <div className="flex justify-between"><dt className="text-ink-secondary">Food subtotal</dt><dd>{formatMYR(mySubtotalSen)}</dd></div>
              <div className="flex justify-between">
                <dt className="text-ink-secondary">
                  Allocated tax{effectiveTaxPercent !== null && (
                    <span className="text-ink-secondary/70"> (~{effectiveTaxPercent}% of subtotal)</span>
                  )}
                </dt>
                <dd>{formatMYR(myAdj.tax)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-ink-secondary">
                  Allocated service charge{effectiveServicePercent !== null && (
                    <span className="text-ink-secondary/70"> (~{effectiveServicePercent}% of subtotal)</span>
                  )}
                </dt>
                <dd>{formatMYR(myAdj.service)}</dd>
              </div>
              <div className="flex justify-between"><dt className="text-ink-secondary">Allocated discount</dt><dd>-{formatMYR(myAdj.discount)}</dd></div>
              <div className="flex justify-between"><dt className="text-ink-secondary">Rounding</dt><dd>{formatMYR(myAdj.rounding)}</dd></div>
              <div className="flex justify-between border-t border-line pt-1 font-semibold">
                <dt>Estimated final share</dt><dd>{formatMYR(myAdj.finalShare)}</dd>
              </div>
            </dl>
            <p className="mt-1 text-xs text-ink-secondary">
              Your estimate is based on your currently claimed items. Final
              amounts may change due to shared items and rounding.
            </p>
          </details>
        )}
      </Card>

      {error && (
        <Card className="border border-error/30 bg-red-50">
          <p role="alert" className="text-sm text-error">{error}</p>
        </Card>
      )}

      <Card>
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-medium">
            Allocation progress: {allocationProgress.allocatedUnits}/{allocationProgress.totalUnits} units
          </h3>
          <button type="button" onClick={load} aria-label="Refresh"
            className="inline-flex size-9 items-center justify-center rounded-xl text-primary hover:bg-primary-soft">
            <RefreshCw aria-hidden="true" className="size-4" />
          </button>
        </div>
        {allocationProgress.isPartiallyAllocated && (
          <p className="mt-1 text-xs text-warning">
            Your estimate is based on your currently claimed items. Final
            amounts may change due to shared items and rounding.
          </p>
        )}
      </Card>

      {items.map((item) => {
        const claims = itemState[item.id]?.claims ?? []
        const myClaim = claims.find((c) => c.participantId === me?.id)
        const wholeClaimed = claims.filter((c) => !c.isShared)
          .reduce((sum, c) => sum + c.portionQuantity, 0)
        const sharedPortions = portions.filter(
          (p) => p.receipt_item_id === item.id && p.is_shared,
        )
        const sharedUnits = sharedPortions.reduce((sum, p) => sum + p.quantity, 0)
        const isFullyClaimed = wholeClaimed + sharedUnits >= item.quantity
        const sharers = sharedPortions.map((portion) => {
          const members = claims.filter((c) => c.portionId === portion.id)
          return {
            portionId: portion.id,
            memberCount: members.length,
            myClaim: members.some((c) => c.participantId === me?.id),
          }
        }).filter((s) => s.memberCount > 0)
        const joinable = sharers.filter((s) => !s.myClaim)
        const myItemShare = foodSubtotals[me?.id ?? '']?.items?.[item.id]

        return (
          <Card key={item.id}>
            <div className="flex items-start justify-between">
              <div>
                <h3 className="font-semibold">{item.name}</h3>
                <p className="text-sm text-ink-secondary">
                  ×{item.quantity} · {formatMYR(item.lineTotalSen)}
                </p>
                {myItemShare !== undefined && (
                  <p className="text-xs font-medium text-primary">
                    My share: {formatMYR(myItemShare)}
                  </p>
                )}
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

            {claims.length > 0 && (
              <p className="mt-2 flex items-center gap-1.5 text-xs text-ink-secondary">
                <Users aria-hidden="true" className="size-3.5" />
                {claims.map((c) => {
                  const p = participants.find((x) => x.id === c.participantId)
                  return p?.nickname ?? 'Someone'
                }).join(', ')}
              </p>
            )}

            {myClaim && (
              <Button variant="ghost" className="mt-2" disabled={pending || isLocked}
                onClick={() => runMutation(() => releaseShare(room.id, myClaim.portionId))}>
                <X aria-hidden="true" className="size-4" /> Remove my claim
              </Button>
            )}

            {!myClaim && !isFullyClaimed && wholeClaimed + sharedUnits < item.quantity && (
              <div className="mt-3 flex flex-wrap gap-2">
                <Button disabled={pending || isLocked}
                  onClick={() => runMutation(() => claimItem(room.id, item.id, 1))}>
                  <CheckCircle2 aria-hidden="true" className="size-4" />
                  Claim {item.quantity - wholeClaimed - sharedUnits === 1 ? 'it' : 'one'}
                </Button>
                {item.quantity - wholeClaimed - sharedUnits > 1 && (
                  <Button variant="secondary" disabled={pending || isLocked}
                    onClick={() => runMutation(() => claimItem(room.id, item.id, item.quantity - wholeClaimed - sharedUnits))}>
                    Claim all {item.quantity - wholeClaimed - sharedUnits}
                  </Button>
                )}
                <Button variant="ghost" disabled={pending || isLocked}
                  onClick={() => runMutation(() => shareItem(room.id, item.id, item.quantity - wholeClaimed - sharedUnits))}>
                  <Share2 aria-hidden="true" className="size-4" /> Share with others
                </Button>
              </div>
            )}

            {joinable.map((s) => (
              <Button key={s.portionId} variant="secondary" className="mt-2" disabled={pending || isLocked}
                onClick={() => runMutation(() => joinShare(room.id, s.portionId, 1))}>
                <Hand aria-hidden="true" className="size-4" />
                Join shared portion ({s.memberCount} {s.memberCount === 1 ? 'person' : 'people'})
              </Button>
            ))}

            {myClaim?.isShared && (
              <p className="mt-1 text-xs text-ink-secondary">
                Sharing this item — cost split equally between sharers.
              </p>
            )}
            {isFullyClaimed && !myClaim && (
              <p className="mt-2 text-xs text-ink-secondary">Fully claimed by others.</p>
            )}
          </Card>
        )
      })}

      {/* Confirmation section */}
      <Card>
        <h3 className="font-semibold">Confirmation</h3>
        <div className="mt-2 space-y-1">
          {participants.map((p) => (
            <div key={p.id} className="flex items-center justify-between py-1">
              <span className="text-sm font-medium">
                {p.nickname} {p.id === me?.id && '(you)'}
              </span>
              <StatusBadge
                tone={p.role === 'LEADER' ? 'info' : p.confirmed ? 'success' : 'neutral'}
                label={p.role === 'LEADER' ? 'Leader (auto)' : p.confirmed ? 'Confirmed' : 'Pending'}
              />
            </div>
          ))}
        </div>
        {!isLocked && allocationProgress.isFullyAllocated && (
          <Button className="mt-3" size="lg" disabled={pending || me?.confirmed}
            onClick={async () => {
              setPending(true)
              try {
                const rev = room.financial_revision
                await confirmAllocations(room.id, rev)
                await load()
              } catch (err) {
                setError(err.message)
              } finally {
                setPending(false)
              }
            }}>
            <CheckCircle2 aria-hidden="true" className="size-4" />
            {me?.confirmed ? 'Confirmed ✓' : 'Confirm my share'}
          </Button>
        )}
        {!allocationProgress.isFullyAllocated && (
          <p className="mt-2 text-xs text-warning">
            Confirm your share once all items are fully allocated.
          </p>
        )}
        {me?.confirmed && (
          <p className="mt-1 text-xs text-success">
            Confirmed — any allocation change will require re-confirmation.
          </p>
        )}
      </Card>

      {/* Leader lock section */}
      {isLeader && (
        <Card>
          <h3 className="font-semibold">Bill locking (leader only)</h3>
          <div className="mt-2 space-y-1">
            <div className="flex justify-between">
              <span className="text-sm text-ink-secondary">All items fully allocated</span>
              <StatusBadge tone={allocationProgress.isFullyAllocated ? 'success' : 'warning'}
                label={allocationProgress.isFullyAllocated ? 'Yes' : 'No'} />
            </div>
            <div className="flex justify-between">
              <span className="text-sm text-ink-secondary">All members confirmed</span>
              <StatusBadge tone={allMembersConfirmed ? 'success' : 'warning'}
                label={allMembersConfirmed ? 'Yes' : 'No'} />
            </div>
          </div>
          {lockBlockReason && (
            <p className="mt-2 text-xs text-warning">{lockBlockReason}</p>
          )}
          <Button className="mt-3" size="lg" disabled={!canLock || pending}
            onClick={() => setLockDialogOpen(true)}>
            <LockOpen aria-hidden="true" className="size-4" />
            Lock bill
          </Button>
          {!canLock && (
            <p className="mt-2 text-xs text-ink-secondary">
              Lock becomes available when all items are fully allocated and all
              members have confirmed their shares.
            </p>
          )}
        </Card>
      )}

      {/* Lock confirmation dialog */}
      {isLeader && (
        <Modal isOpen={lockDialogOpen} onClose={() => setLockDialogOpen(false)}
          title="Lock bill?">
          <p className="text-sm text-ink-secondary">
            Locking makes all allocations and amounts final. Claims cannot be
            changed afterward. This cannot be undone.
          </p>
          <div className="mt-3 flex gap-2 justify-end">
            <Button variant="secondary" onClick={() => setLockDialogOpen(false)}>Cancel</Button>
            <Button onClick={async () => {
              setLockDialogOpen(false)
              setPending(true)
              try {
                const { supabase } = await import('../lib/supabase')
                const { error: lockError } = await supabase.rpc('lock_bill', {
                  p_room_id: room.id,
                })
                if (lockError) throw lockError
                await load()
              } catch (err) {
                setError(err.message)
              } finally {
                setPending(false)
              }
            }}>
              <Lock aria-hidden="true" className="size-4" /> Lock bill
            </Button>
          </div>
        </Modal>
      )}

      {isMock && (
        <p className="text-center text-xs text-ink-secondary">
          Mock mode — claims are sample data only.
        </p>
      )}
    </div>
  )
}

export default SplitPage
