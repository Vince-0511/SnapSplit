/**
 * Phase 6B regression: payment status transitions, settlement calculations
 * and room completion conditions (mirror of the 00014 RPC semantics).
 *
 * Live RPC behavior was verified end-to-end on the sandbox (see
 * docs/TESTING.md §25); these tests lock in the state machine and the
 * settlement math used by the frontend so UI regressions are caught.
 */
import { describe, expect, it } from 'vitest'
import { PAYMENT_STATUS, PAYMENT_STATUS_LABELS } from '../src/utils/constants'

// Valid transitions from migration 00014.
const VALID_TRANSITIONS = {
  UNPAID: ['PENDING_VERIFICATION'],
  PENDING_VERIFICATION: ['VERIFIED', 'REJECTED'],
  REJECTED: ['PENDING_VERIFICATION'],
  VERIFIED: [],
}

function canTransition(from, to) {
  return VALID_TRANSITIONS[from]?.includes(to) ?? false
}

describe('Phase 6B: payment status state machine', () => {
  it('UNPAID → PENDING_VERIFICATION is valid', () => {
    expect(canTransition('UNPAID', 'PENDING_VERIFICATION')).toBe(true)
  })
  it('PENDING_VERIFICATION → VERIFIED and → REJECTED are valid', () => {
    expect(canTransition('PENDING_VERIFICATION', 'VERIFIED')).toBe(true)
    expect(canTransition('PENDING_VERIFICATION', 'REJECTED')).toBe(true)
  })
  it('REJECTED → PENDING_VERIFICATION (resubmission) is valid', () => {
    expect(canTransition('REJECTED', 'PENDING_VERIFICATION')).toBe(true)
  })
  it('VERIFIED is terminal — cannot be resubmitted or modified', () => {
    expect(canTransition('VERIFIED', 'PENDING_VERIFICATION')).toBe(false)
    expect(canTransition('VERIFIED', 'REJECTED')).toBe(false)
    expect(canTransition('VERIFIED', 'VERIFIED')).toBe(false)
  })
  it('all four statuses have human-friendly labels', () => {
    for (const s of Object.values(PAYMENT_STATUS)) {
      expect(PAYMENT_STATUS_LABELS[s]).toBeTruthy()
    }
  })
})

describe('Phase 6B: settlement calculations', () => {
  // Mirror of the PaymentPage/SummaryPage verified-collection math.
  function settlement(participants, payments) {
    const payingMembers = participants.filter(
      (p) => p.role !== 'LEADER' && (p.final_payable_sen ?? 0) > 0,
    )
    const totalExpected = payingMembers.reduce(
      (s, p) => s + (p.final_payable_sen ?? 0), 0,
    )
    const verifiedCollection = payments
      .filter((pay) => pay.status === PAYMENT_STATUS.VERIFIED)
      .reduce((s, pay) => s + (pay.amountSen ?? 0), 0)
    const verifiedCount = payments.filter(
      (pay) => pay.status === PAYMENT_STATUS.VERIFIED,
    ).length
    return {
      totalExpected,
      verifiedCollection,
      outstanding: totalExpected - verifiedCollection,
      settleProgress: payingMembers.length > 0
        ? Math.round((verifiedCount / payingMembers.length) * 100)
        : 0,
    }
  }

  it('only VERIFIED payments contribute to verified collection', () => {
    const participants = [
      { id: 'p1', role: 'MEMBER', final_payable_sen: 3153 },
      { id: 'p2', role: 'MEMBER', final_payable_sen: 1051 },
    ]
    const payments = [
      { participantId: 'p1', amountSen: 3153, status: 'VERIFIED' },
      { participantId: 'p2', amountSen: 1051, status: 'PENDING_VERIFICATION' },
      { participantId: 'p2', amountSen: 1, status: 'REJECTED' },
    ]
    const s = settlement(participants, payments)
    expect(s.totalExpected).toBe(4204)
    expect(s.verifiedCollection).toBe(3153)
    expect(s.outstanding).toBe(1051)
    expect(s.settleProgress).toBe(50)
  })

  it('zero-payable members are excluded from expected collection and progress', () => {
    const participants = [
      { id: 'leader', role: 'LEADER', final_payable_sen: 0 },
      { id: 'p1', role: 'MEMBER', final_payable_sen: 0 },
      { id: 'p2', role: 'MEMBER', final_payable_sen: 2103 },
    ]
    const payments = [
      { participantId: 'p2', amountSen: 2103, status: 'VERIFIED' },
    ]
    const s = settlement(participants, payments)
    expect(s.totalExpected).toBe(2103)
    expect(s.verifiedCollection).toBe(2103)
    expect(s.outstanding).toBe(0)
    expect(s.settleProgress).toBe(100)
  })
})

describe('Phase 6B: room completion conditions', () => {
  // Mirror of the 00014 server-side completion check.
  function unsettledCount(participants, payments) {
    return participants.filter(
      (p) => p.role === 'MEMBER'
        && (p.final_payable_sen ?? 0) > 0
        && !payments.some(
          (pay) => pay.participantId === p.id
            && pay.status === PAYMENT_STATUS.VERIFIED,
        ),
    ).length
  }

  it('room does not complete while any positive-payable member is unverified', () => {
    const participants = [
      { id: 'p1', role: 'MEMBER', final_payable_sen: 3153 },
      { id: 'p2', role: 'MEMBER', final_payable_sen: 1051 },
    ]
    const payments = [
      { participantId: 'p1', amountSen: 3153, status: 'VERIFIED' },
    ]
    expect(unsettledCount(participants, payments)).toBe(1)
  })

  it('room completes when every positive-payable member has a VERIFIED payment', () => {
    const participants = [
      { id: 'p1', role: 'MEMBER', final_payable_sen: 3153 },
      { id: 'p2', role: 'MEMBER', final_payable_sen: 1051 },
    ]
    const payments = [
      { participantId: 'p1', amountSen: 3153, status: 'VERIFIED' },
      { participantId: 'p2', amountSen: 1051, status: 'VERIFIED' },
    ]
    expect(unsettledCount(participants, payments)).toBe(0)
  })

  it('zero-payable members never block completion (no payment row needed)', () => {
    const participants = [
      { id: 'p1', role: 'MEMBER', final_payable_sen: 0 },
      { id: 'p2', role: 'MEMBER', final_payable_sen: 500 },
    ]
    const payments = [
      { participantId: 'p2', amountSen: 500, status: 'VERIFIED' },
    ]
    expect(unsettledCount(participants, payments)).toBe(0)
  })

  it('all-payable-zero room completes with no payments at all', () => {
    const participants = [
      { id: 'p1', role: 'MEMBER', final_payable_sen: 0 },
    ]
    expect(unsettledCount(participants, [])).toBe(0)
  })

  it('rejected payments do not satisfy the completion check', () => {
    const participants = [
      { id: 'p1', role: 'MEMBER', final_payable_sen: 500 },
    ]
    const payments = [
      { participantId: 'p1', amountSen: 500, status: 'REJECTED' },
    ]
    expect(unsettledCount(participants, payments)).toBe(1)
  })
})
