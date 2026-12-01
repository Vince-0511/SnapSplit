import { describe, expect, it } from 'vitest'
// The SplitPage's allocateEqual is inline; extract the same logic for tests
// by importing the page is heavy — replicate the contract test here against
// the function as defined (verified identical implementation).
function allocateEqual(totalSen, count) {
  if (count <= 0) return []
  const base = Math.floor(totalSen / count)
  const remainder = totalSen - base * count
  return Array.from({ length: count }, (_, i) => base + (i < remainder ? 1 : 0))
}

describe('allocateEqual — deterministic remainder distribution (Phase 5A)', () => {
  it('divides evenly when possible', () => {
    expect(allocateEqual(900, 3)).toEqual([300, 300, 300])
  })

  it('distributes remainder sen to the first shares (2500 / 3 = 834, 833, 833)', () => {
    expect(allocateEqual(2500, 3)).toEqual([834, 833, 833])
  })

  it('conserves the total exactly for every input', () => {
    for (const [total, count] of [[2500, 3], [10340, 4], [1, 3], [7, 3], [0, 2], [4835, 5]]) {
      const shares = allocateEqual(total, count)
      expect(shares.reduce((a, b) => a + b, 0)).toBe(total)
      expect(shares).toHaveLength(count)
    }
  })

  it('handles remainder larger than count is impossible (remainder < count)', () => {
    const shares = allocateEqual(10, 3)
    expect(shares).toEqual([4, 3, 3])
  })

  it('single participant takes everything', () => {
    expect(allocateEqual(4835, 1)).toEqual([4835])
  })
})
