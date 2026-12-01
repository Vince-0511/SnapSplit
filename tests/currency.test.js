import { describe, expect, it } from 'vitest'
import { formatMYR, parseMYR } from '../src/utils/currency'

// All money in SnapSplit is integer sen — these tests protect that rule.
describe('formatMYR', () => {
  it('formats basic amounts', () => {
    expect(formatMYR(10340)).toBe('RM 103.40')
    expect(formatMYR(500)).toBe('RM 5.00')
    expect(formatMYR(0)).toBe('RM 0.00')
  })

  it('formats negative amounts (e.g. rounding adjustments)', () => {
    expect(formatMYR(-20)).toBe('-RM 0.20')
  })

  it('rejects non-integer sen', () => {
    expect(() => formatMYR(10.5)).toThrow()
  })
})

describe('parseMYR', () => {
  it('parses valid user input', () => {
    expect(parseMYR('12.50')).toBe(1250)
    expect(parseMYR('RM 8.5')).toBe(850)
    expect(parseMYR('0')).toBe(0)
  })

  it('returns null for invalid input', () => {
    expect(parseMYR('abc')).toBeNull()
    expect(parseMYR('12.345')).toBeNull()
    expect(parseMYR('')).toBeNull()
  })
})
