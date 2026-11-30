import { Effect, Exit } from 'effect'
import { describe, expect, test } from 'vitest'

import { parseConfig } from './config'

const validEnvironment = {
  VITE_RPC_URL: 'http://127.0.0.1:8545',
  VITE_CHAIN_ID: '31337',
  VITE_FACTORY_ADDRESS: '0x5FbDB2315678afecb367f032d93F642f64180Aa3',
  VITE_DEPLOYMENT_BLOCK: '12',
  VITE_NETWORK_NAME: 'Anvil',
}

describe('Vite configuration boundary', () => {
  test('maps VITE names and parses chain values', async () => {
    const result = await Effect.runPromise(
      Effect.exit(parseConfig(validEnvironment)),
    )

    expect(Exit.isSuccess(result)).toBe(true)
    if (Exit.isSuccess(result)) {
      expect(result.value).toEqual({
        rpcUrl: validEnvironment.VITE_RPC_URL,
        chainId: 31337,
        factoryAddress: '0x5fbdb2315678afecb367f032d93f642f64180aa3',
        deploymentBlock: 12n,
        networkName: 'Anvil',
      })
    }
  })

  test('normalizes a mixed-case factory address to lowercase', async () => {
    const result = await Effect.runPromise(
      Effect.exit(
        parseConfig({
          ...validEnvironment,
          VITE_FACTORY_ADDRESS: '0x5FbDB2315678afecb367f032d93F642f64180Aa3',
        }),
      ),
    )

    expect(Exit.isSuccess(result)).toBe(true)
    if (Exit.isSuccess(result)) {
      expect(result.value.factoryAddress).toBe(
        '0x5fbdb2315678afecb367f032d93f642f64180aa3',
      )
    }
  })

  test('accepts an HTTPS Alchemy RPC URL', async () => {
    const result = await Effect.runPromise(
      Effect.exit(
        parseConfig({
          ...validEnvironment,
          VITE_RPC_URL: 'https://eth-sepolia.g.alchemy.com/v2/test-key',
          VITE_CHAIN_ID: '11155111',
          VITE_NETWORK_NAME: 'Ethereum Sepolia',
        }),
      ),
    )

    expect(Exit.isSuccess(result)).toBe(true)
  })

  test('rejects a remote HTTP RPC URL', async () => {
    const result = await Effect.runPromise(
      Effect.exit(
        parseConfig({
          ...validEnvironment,
          VITE_RPC_URL: 'http://alchemy.example/v2/test-key',
        }),
      ),
    )

    expect(Exit.isFailure(result)).toBe(true)
  })

  test('rejects a missing RPC URL', async () => {
    const result = await Effect.runPromise(
      Effect.exit(
        parseConfig({ ...validEnvironment, VITE_RPC_URL: undefined }),
      ),
    )

    expect(Exit.isFailure(result)).toBe(true)
  })

  test('rejects the zero factory address', async () => {
    const result = await Effect.runPromise(
      Effect.exit(
        parseConfig({
          ...validEnvironment,
          VITE_FACTORY_ADDRESS: '0x0000000000000000000000000000000000000000',
        }),
      ),
    )

    expect(Exit.isFailure(result)).toBe(true)
  })

  test('rejects a non-numeric chain ID', async () => {
    const result = await Effect.runPromise(
      Effect.exit(parseConfig({ ...validEnvironment, VITE_CHAIN_ID: 'anvil' })),
    )

    expect(Exit.isFailure(result)).toBe(true)
  })
})
