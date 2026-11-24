import { describe, expect, test } from 'vitest'

import { mapActionError } from './viem'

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
