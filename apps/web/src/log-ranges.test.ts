import { describe, expect, test } from 'vitest'

import { buildLogRanges } from './log-ranges'

describe('buildLogRanges', () => {
  test('returns one inclusive range for a single block', () => {
    expect(buildLogRanges(7n, 7n, 2_000n)).toEqual([
      { fromBlock: 7n, toBlock: 7n },
    ])
  })

  test('does not split an exact range-size boundary', () => {
    expect(buildLogRanges(0n, 1_999n, 2_000n)).toEqual([
      { fromBlock: 0n, toBlock: 1_999n },
    ])
  })

  test('splits the first block after a boundary', () => {
    expect(buildLogRanges(0n, 2_000n, 2_000n)).toEqual([
      { fromBlock: 0n, toBlock: 1_999n },
      { fromBlock: 2_000n, toBlock: 2_000n },
    ])
  })

  test('preserves a nonzero deployment block and clamps the final range', () => {
    expect(buildLogRanges(100n, 2_299n, 2_000n)).toEqual([
      { fromBlock: 100n, toBlock: 2_099n },
      { fromBlock: 2_100n, toBlock: 2_299n },
    ])
  })

  test('returns no ranges when the deployment block is after the snapshot', () => {
    expect(buildLogRanges(10n, 9n, 2_000n)).toEqual([])
  })

  test('rejects a zero range size', () => {
    expect(() => buildLogRanges(0n, 10n, 0n)).toThrow(
      'Log range size must be positive',
    )
  })
})
