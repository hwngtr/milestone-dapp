import { Data, Effect, Schema } from 'effect'

import { Address } from './model'

const RpcUrl = Schema.String.pipe(
  Schema.refine((value: string): value is string => {
    try {
      const url = new URL(value)
      return (
        url.protocol === 'https:' ||
        (url.protocol === 'http:' &&
          (url.hostname === 'localhost' ||
            url.hostname === '127.0.0.1' ||
            url.hostname === '[::1]'))
      )
    } catch {
      return false
    }
  }),
)

const ChainId = Schema.Number.pipe(
  Schema.refine(
    (value: number): value is number =>
      Number.isSafeInteger(value) && value > 0,
  ),
)

const DeploymentBlock = Schema.BigInt.check(
  Schema.isGreaterThanOrEqualToBigInt(0n),
)

const FactoryAddress = Address.check(Schema.isPattern(/^(?!0x0{40}$)/))

const NetworkName = Schema.String.pipe(
  Schema.refine((value: string): value is string => value.trim().length > 0),
)

const ViteEnvironment = Schema.Struct({
  VITE_RPC_URL: Schema.String,
  VITE_CHAIN_ID: Schema.NumberFromString,
  VITE_FACTORY_ADDRESS: Schema.String,
  VITE_DEPLOYMENT_BLOCK: Schema.BigIntFromString,
  VITE_NETWORK_NAME: Schema.String,
})

/** Parsed Vite environment values consumed by the chain adapter. */
export const AppConfig = Schema.Struct({
  rpcUrl: RpcUrl,
  chainId: ChainId,
  factoryAddress: FactoryAddress,
  deploymentBlock: DeploymentBlock,
  networkName: NetworkName,
})
/** Validated application configuration. The RPC URL stays outside the Model. */
export type AppConfig = typeof AppConfig.Type

/** Configuration parsing failure with a corrective action. */
export class ConfigError extends Data.TaggedError('ConfigError')<{
  readonly operation: 'parse VITE configuration'
  readonly reason: 'invalid or missing VITE environment value'
  readonly message: string
}> {}

const decodeViteEnvironment = Schema.decodeUnknownEffect(ViteEnvironment)
const decodeConfig = Schema.decodeUnknownEffect(AppConfig)

/**
 * Parses Vite's environment record into validated application configuration.
 * @param input Raw environment values from the Vite boundary.
 */
export const parseConfig = (
  input: unknown,
): Effect.Effect<AppConfig, ConfigError> =>
  decodeViteEnvironment(input).pipe(
    Effect.flatMap(environment =>
      decodeConfig({
        rpcUrl: environment.VITE_RPC_URL,
        chainId: environment.VITE_CHAIN_ID,
        factoryAddress: environment.VITE_FACTORY_ADDRESS.toLowerCase(),
        deploymentBlock: environment.VITE_DEPLOYMENT_BLOCK,
        networkName: environment.VITE_NETWORK_NAME,
      }),
    ),
    Effect.mapError(
      () =>
        new ConfigError({
          operation: 'parse VITE configuration',
          reason: 'invalid or missing VITE environment value',
          message:
            'The application could not read its network configuration. Copy .env.example to .env, set all VITE values, and restart the dev server.',
        }),
    ),
  )

/** Reads import.meta.env once and validates it at the configuration boundary. */
export const loadConfig: Effect.Effect<AppConfig, ConfigError> = Effect.suspend(
  () => parseConfig(import.meta.env),
)
