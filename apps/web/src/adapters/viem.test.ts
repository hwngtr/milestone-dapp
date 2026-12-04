import { Effect, Exit } from 'effect'
import { afterEach, describe, expect, test, vi } from 'vitest'

import {
  Address,
  TransactionHash,
  TransactionIntent,
  TransactionReceipt,
} from '../model'
import { testData } from '../test-fixtures'
import {
  makeChainService,
  mapActionError,
  parseTransactionReceipt,
} from './viem'

afterEach(() => {
  vi.unstubAllGlobals()
})

type RpcRequest = {
  readonly id: number
  readonly method: string
  readonly params: unknown
}

type RpcReply =
  | { readonly result: unknown }
  | {
      readonly error: {
        readonly code: number
        readonly message: string
        readonly data?: unknown
      }
    }

const decodeRpcRequest = (input: unknown): RpcRequest => {
  if (
    typeof input !== 'object' ||
    input === null ||
    !('id' in input) ||
    typeof input.id !== 'number' ||
    !('method' in input) ||
    typeof input.method !== 'string'
  ) {
    throw new Error('Invalid JSON-RPC request.')
  }
  return {
    id: input.id,
    method: input.method,
    params: 'params' in input ? input.params : [],
  }
}

const stubRpc = (reply: (request: RpcRequest) => RpcReply) => {
  const requests: Array<RpcRequest> = []
  const fetchMock = vi.fn(
    async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body: unknown = JSON.parse(String(init?.body))
      const request = decodeRpcRequest(body)
      requests.push(request)
      return new Response(
        JSON.stringify({ jsonrpc: '2.0', id: request.id, ...reply(request) }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    },
  )
  vi.stubGlobal('fetch', fetchMock)
  return { fetchMock, requests }
}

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

  test('maps a nested estimate-gas revert to a non-retryable contract error', () => {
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

    expect(error.code).toBe('CONTRACT_REJECTED')
    expect(error.retryable).toBe(false)
  })

  test('maps a genuine non-revert gas estimation failure separately', () => {
    const error = mapActionError('submit transaction', {
      name: 'EstimateGasExecutionError',
      message: 'cannot estimate gas; transaction may fail',
      cause: {
        name: 'UnknownNodeError',
        message: 'RPC request failed',
      },
    })

    expect(error.code).toBe('GAS_ESTIMATION_FAILED')
    expect(error.retryable).toBe(true)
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

describe('submit transaction account boundary', () => {
  const expectedAccount = Address.make(
    '0x5FbDB2315678afecb367f032d93F642f64180aa3',
  )
  const changedAccount = Address.make(
    '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
  )
  const hash = TransactionHash.make(
    '0x1111111111111111111111111111111111111111111111111111111111111111',
  )
  const intent = TransactionIntent.Finalize({
    campaign: testData.campaignSummary.address,
  })

  const stubAnvilRpc = (
    options: {
      readonly estimateGas?: RpcReply
      readonly pendingNonce?: number
      readonly expectedNonce?: number
      readonly receipt?: unknown
    } = {},
  ) =>
    stubRpc(({ method }) => {
      if (method === 'eth_fillTransaction') {
        return { error: { code: -32601, message: 'Method not found' } }
      }
      if (method === 'eth_getTransactionCount') {
        return { result: `0x${(options.expectedNonce ?? 0).toString(16)}` }
      }
      if (method === 'eth_getBlockByNumber') {
        return {
          result: {
            baseFeePerGas: '0x1',
            number: '0x1',
            timestamp: '0x1',
            gasLimit: '0x1c9c380',
            gasUsed: '0x0',
            transactions: [],
          },
        }
      }
      if (method === 'eth_maxPriorityFeePerGas') {
        return { result: '0x1' }
      }
      if (method === 'eth_estimateGas') {
        return options.estimateGas ?? { result: '0x5208' }
      }
      if (method === 'eth_getTransactionByHash') {
        return {
          result: {
            blockNumber: null,
            from: expectedAccount,
            nonce: `0x${(options.pendingNonce ?? 0).toString(16)}`,
          },
        }
      }
      if (method === 'eth_getTransactionReceipt') {
        return {
          result: options.receipt === undefined ? null : options.receipt,
        }
      }
      if (method === 'anvil_dropTransaction') {
        return { result: null }
      }
      return { error: { code: -32601, message: `Unexpected method ${method}` } }
    })

  const stubBrowserAccount = (account: typeof Address.Type) => {
    const request = vi.fn(async ({ method }: { method: string }) => {
      if (method === 'eth_accounts') {
        return [account]
      }
      if (method === 'eth_chainId') {
        return '0x7a69'
      }
      if (method === 'eth_sendTransaction') {
        return hash
      }
      throw new Error(`Unexpected provider method ${method}.`)
    })
    vi.stubGlobal('window', {
      ethereum: {
        request,
        on: vi.fn(),
        removeListener: vi.fn(),
      },
    })
    return request
  }

  test('rejects a different browser account before broadcast', async () => {
    const request = stubBrowserAccount(changedAccount)
    const chain = makeChainService(testData.config)

    const error = await Effect.runPromise(
      Effect.flip(chain.submitTransaction(intent, expectedAccount)),
    )

    expect(error.code).toBe('WALLET_ACCOUNT_CHANGED')
    expect(error.retryable).toBe(true)
    expect(error.message).toContain('Select the account')
    expect(request).not.toHaveBeenCalledWith(
      expect.objectContaining({ method: 'eth_sendTransaction' }),
    )
  })

  test('accepts the same browser account with different letter case', async () => {
    const request = stubBrowserAccount(
      Address.make('0x5fbdb2315678afecb367f032d93f642f64180aa3'),
    )
    stubAnvilRpc()
    const chain = makeChainService(testData.config)

    const result = await Effect.runPromise(
      chain.submitTransaction(intent, expectedAccount),
    )

    expect(result).toBe(hash)
    expect(request.mock.calls.map(([request]) => request.method)).toContain(
      'eth_sendTransaction',
    )
  })

  test('returns the broadcast hash without post-broadcast transaction lookups', async () => {
    const request = stubBrowserAccount(expectedAccount)
    const rpc = stubAnvilRpc()
    const chain = makeChainService(testData.config)

    const result = await Effect.runPromise(
      chain.submitTransaction(intent, expectedAccount),
    )

    expect(result).toBe(hash)
    expect(
      request.mock.calls.filter(
        ([request]) => request.method === 'eth_sendTransaction',
      ),
    ).toHaveLength(1)
    expect(rpc.requests.map(({ method }) => method)).not.toContain(
      'eth_getTransactionByHash',
    )
    expect(rpc.requests.map(({ method }) => method)).not.toContain(
      'eth_getTransactionCount',
    )
  })

  test('returns the available mined receipt despite a simulated nonce gap', async () => {
    const rpc = stubAnvilRpc({
      pendingNonce: 3,
      expectedNonce: 0,
      receipt: {
        transactionHash: hash,
        status: '0x1',
        blockNumber: '0x2a',
      },
    })
    const chain = makeChainService(testData.config)

    const result = await Effect.runPromise(chain.waitForReceipt(hash))

    expect(result).toEqual(
      TransactionReceipt.Confirmed({ hash, blockNumber: 42n }),
    )
    expect(rpc.requests.map(({ method }) => method)).not.toContain(
      'eth_getTransactionByHash',
    )
    expect(rpc.requests.map(({ method }) => method)).not.toContain(
      'eth_getTransactionCount',
    )
  })

  test('fails immediately when an unmined local Anvil tx is stuck behind a stale nonce', async () => {
    const rpc = stubAnvilRpc({
      pendingNonce: 3,
      expectedNonce: 0,
      receipt: null,
    })
    const chain = makeChainService(testData.config)

    const error = await Effect.runPromise(
      Effect.flip(chain.waitForReceipt(hash)),
    )

    expect(error.code).toBe('WALLET_REQUEST_FAILED')
    expect(error.message).toMatch(/nonce #3.*nonce #0/i)
    expect(rpc.requests.map(({ method }) => method)).toContain(
      'anvil_dropTransaction',
    )
  })

  test('stops before wallet submission when estimate gas contains a nested revert', async () => {
    const request = stubBrowserAccount(expectedAccount)
    stubAnvilRpc({
      estimateGas: {
        error: {
          code: -32602,
          message: 'cannot estimate gas; transaction may fail',
          data: {
            name: 'ExecutionRevertedError',
            message: 'execution reverted',
          },
        },
      },
    })
    const chain = makeChainService(testData.config)

    const error = await Effect.runPromise(
      Effect.flip(chain.submitTransaction(intent, expectedAccount)),
    )

    expect(error.code).toBe('CONTRACT_REJECTED')
    expect(error.retryable).toBe(false)
    expect(request).not.toHaveBeenCalledWith(
      expect.objectContaining({ method: 'eth_sendTransaction' }),
    )
  })

  test('maps pending MetaMask popup (-32002) and stale Anvil nonce errors to actionable guidance', () => {
    const pending = mapActionError(
      'submit transaction',
      { code: -32002, message: 'Request already pending' },
      'wallet',
    )
    expect(pending.code).toBe('WALLET_REQUEST_FAILED')
    expect(pending.message).toContain('existing MetaMask popup')

    const staleNonce = mapActionError(
      'submit transaction',
      {
        code: -32603,
        data: {
          originalError: { message: 'nonce too low: next nonce 0, tx nonce 3' },
        },
      },
      'wallet',
    )
    expect(staleNonce.code).toBe('WALLET_REQUEST_FAILED')
    expect(staleNonce.message).toContain('Clear activity tab data')
  })

  test('prefers pure MetaMask inside window.ethereum.providers', async () => {
    const decoyRequest = vi.fn(async () => {
      throw new Error('Should not call decoy provider')
    })
    const metamaskRequest = vi.fn(async ({ method }: { method: string }) => {
      if (method === 'eth_accounts') {
        return [expectedAccount]
      }
      if (method === 'eth_chainId') {
        return '0x7a69'
      }
      return hash
    })
    vi.stubGlobal('window', {
      ethereum: {
        request: decoyRequest,
        on: vi.fn(),
        removeListener: vi.fn(),
        providers: [
          {
            isMetaMask: true,
            isRabby: true,
            request: decoyRequest,
            on: vi.fn(),
            removeListener: vi.fn(),
          },
          {
            isMetaMask: true,
            request: metamaskRequest,
            on: vi.fn(),
            removeListener: vi.fn(),
          },
        ],
      },
    })

    const chain = makeChainService(testData.config)
    const maybeWallet = await Effect.runPromise(chain.readWallet)
    expect(maybeWallet._tag).toBe('Some')
    expect(decoyRequest).not.toHaveBeenCalled()
    expect(metamaskRequest).toHaveBeenCalled()
  })
})
