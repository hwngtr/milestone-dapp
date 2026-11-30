/** Inclusive block range used for one provider log request. */
export interface BlockLogRange {
  readonly fromBlock: bigint
  readonly toBlock: bigint
}

/**
 * Splits an inclusive block interval into bounded, ordered log ranges.
 * @param fromBlock First block to read.
 * @param toBlock Last block to read.
 * @param rangeSize Maximum number of blocks in one request.
 */
export const buildLogRanges = (
  fromBlock: bigint,
  toBlock: bigint,
  rangeSize: bigint,
): ReadonlyArray<BlockLogRange> => {
  if (rangeSize <= 0n) {
    throw new Error('Log range size must be positive')
  }
  if (fromBlock > toBlock) {
    return []
  }
  const rangeCount = Number((toBlock - fromBlock) / rangeSize + 1n)
  return Array.from({ length: rangeCount }, (_, index) => {
    const start = fromBlock + BigInt(index) * rangeSize
    const end = start + rangeSize - 1n
    return {
      fromBlock: start,
      toBlock: end < toBlock ? end : toBlock,
    }
  })
}
