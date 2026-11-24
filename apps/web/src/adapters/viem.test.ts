import { Effect, Exit } from 'effect'
import { describe, expect, test } from 'vitest'

import { TransactionHash, TransactionReceipt } from '../model'
import { mapActionError, parseTransactionReceipt } from './viem'

describe('transaction receipt boundary', () => {
  const hash = TransactionHash.make(
    '0x1111111111111111111111111111111111111111111111111111111111111111',
  )

  test('accepts a successful receipt for the requested hash', async () => {
    const result = await Effect.runPromise(
      Effect.exit(
        parseTransactionReceipt(hash, {
          transactionHash: hash,
          status: 'success',
          blockNumber: 42n,
        }),
      ),
    )

    expect(Exit.isSuccess(result)).toBe(true)
    if (Exit.isSuccess(result)) {
      expect(result.value).toEqual(
        TransactionReceipt.Confirmed({ hash, blockNumber: 42n }),
      )
    }
  })

  test('accepts a reverted receipt for the requested hash', async () => {
    const result = await Effect.runPromise(
      Effect.exit(
        parseTransactionReceipt(hash, {
          transactionHash: hash,
          status: 'reverted',
          blockNumber: 43n,
        }),
      ),
    )

    expect(Exit.isSuccess(result)).toBe(true)
    if (Exit.isSuccess(result)) {
      expect(result.value).toEqual(
        TransactionReceipt.Reverted({ hash, blockNumber: 43n }),
      )
    }
  })

  test('rejects a receipt for a different transaction hash', async () => {
    const result = await Effect.runPromise(
      Effect.exit(
        parseTransactionReceipt(hash, {
          transactionHash:
            '0x2222222222222222222222222222222222222222222222222222222222222222',
          status: 'success',
          blockNumber: 44n,
        }),
      ),
    )

    expect(Exit.isFailure(result)).toBe(true)
  })

  test('rejects a malformed receipt hash', async () => {
    const result = await Effect.runPromise(
      Effect.exit(
        parseTransactionReceipt(hash, {
          transactionHash: 'not-a-hash',
          status: 'success',
          blockNumber: 45n,
        }),
      ),
    )

    expect(Exit.isFailure(result)).toBe(true)
  })
})

describe('wallet and RPC error mapping', () => {
  test('maps user rejection to a stable wallet error', () => {
    const error = mapActionError('submit transaction', {
      code: 4001,
      message: 'User rejected the request.',
    })

    expect(error.code).toBe('USER_REJECTED')
    expect(error.retryable).toBe(true)
  })

  test('maps insufficient funds separately from RPC unavailability', () => {
    const error = mapActionError(
      'submit transaction',
      {
        code: -32000,
        message: 'insufficient funds for gas * price + value',
      },
      'wallet',
    )

    expect(error.code).toBe('INSUFFICIENT_FUNDS')
    expect(error.message).toContain('Add funds')
  })

  test('maps gas estimation failure before a nested revert', () => {
    const error = mapActionError(
      'submit transaction',
      {
        name: 'EstimateGasExecutionError',
        message: 'cannot estimate gas; transaction may fail',
        cause: {
          name: 'ExecutionRevertedError',
          message: 'execution reverted',
        },
      },
      'wallet',
    )

    expect(error.code).toBe('GAS_ESTIMATION_FAILED')
  })

  test('maps a contract revert to a non-retryable contract error', () => {
    const error = mapActionError('release milestone', {
      name: 'ExecutionRevertedError',
      message: 'execution reverted',
    })

    expect(error.code).toBe('CONTRACT_REJECTED')
    expect(error.retryable).toBe(false)
  })

  test('maps a generic RPC failure to RPC unavailability', () => {
    const error = mapActionError(
      'read campaign detail',
      new Error('Failed to fetch'),
    )

    expect(error.code).toBe('RPC_UNAVAILABLE')
  })

  test('maps a generic wallet failure to a wallet request error', () => {
    const error = mapActionError(
      'submit transaction',
      new Error('MetaMask request failed'),
      'wallet',
    )

    expect(error.code).toBe('WALLET_REQUEST_FAILED')
  })
})
