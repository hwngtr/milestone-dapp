import {
  Effect,
  Array as EffectArray,
  Layer,
  Option,
  Schema,
  Stream,
} from 'effect'
import {
  type EIP1193Provider,
  type Hash,
  type ParseEventLogsReturnType,
  type PublicClient,
  createPublicClient,
  createTestClient,
  createWalletClient,
  custom,
  defineChain,
  http,
  keccak256,
  parseAbi,
  parseEventLogs,
  stringToBytes,
} from 'viem'

import { campaignAbi, factoryAbi } from '../abi'
import { ChainService } from '../chain'
import type { AppConfig } from '../config'
import {
  campaignStatusFromNumber,
  formatEthCompact,
  milestoneStatusFromNumber,
} from '../domain'
import { buildLogRanges } from '../log-ranges'
import {
  type ActionError,
  Address,
  CampaignActivityEvent,
  CampaignDetail,
  CampaignListing,
  CampaignSummary,
  EvidenceHash,
  FactoryInfo,
  Milestone,
  TransactionHash,
  TransactionIntent,
  TransactionReceipt,
  WalletEvent,
  WalletSnapshot,
} from '../model'

const campaignContractAbi = parseAbi(campaignAbi)
const factoryContractAbi = parseAbi(factoryAbi)

const ProviderSchema = Schema.declare(
  (input: unknown): input is EIP1193Provider =>
    typeof input === 'object' &&
    input !== null &&
    'request' in input &&
    typeof input.request === 'function' &&
    'on' in input &&
    typeof input.on === 'function' &&
    'removeListener' in input &&
    typeof input.removeListener === 'function',
)

const ErrorShape = Schema.Struct({
  code: Schema.optional(Schema.Union([Schema.Number, Schema.String])),
  message: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  shortMessage: Schema.optional(Schema.String),
  details: Schema.optional(Schema.String),
  cause: Schema.optional(Schema.Unknown),
  data: Schema.optional(Schema.Unknown),
  originalError: Schema.optional(Schema.Unknown),
})

const decodeProvider = Schema.decodeUnknownOption(ProviderSchema)

const isMetaMaskFlag = (candidate: unknown): boolean =>
  typeof candidate === 'object' &&
  candidate !== null &&
  Reflect.get(candidate, 'isMetaMask') === true

const isPureMetaMask = (candidate: unknown): boolean =>
  typeof candidate === 'object' &&
  candidate !== null &&
  Reflect.get(candidate, 'isMetaMask') === true &&
  Reflect.get(candidate, 'isBraveWallet') !== true &&
  Reflect.get(candidate, 'isRabby') !== true &&
  Reflect.get(candidate, 'isPhantom') !== true

const selectInjectedProvider = (): Option.Option<EIP1193Provider> => {
  if (typeof window === 'undefined') {
    return Option.none()
  }
  const injected: unknown = Reflect.get(window, 'ethereum')
  if (typeof injected === 'object' && injected !== null) {
    const maybeProviders: unknown = Reflect.get(injected, 'providers')
    if (Array.isArray(maybeProviders)) {
      const pureMetaMask = maybeProviders.find(
        candidate =>
          isPureMetaMask(candidate) && Option.isSome(decodeProvider(candidate)),
      )
      if (pureMetaMask !== undefined) {
        return decodeProvider(pureMetaMask)
      }
      const anyMetaMask = maybeProviders.find(
        candidate =>
          isMetaMaskFlag(candidate) && Option.isSome(decodeProvider(candidate)),
      )
      if (anyMetaMask !== undefined) {
        return decodeProvider(anyMetaMask)
      }
      const firstValid = maybeProviders.find(candidate =>
        Option.isSome(decodeProvider(candidate)),
      )
      if (firstValid !== undefined) {
        return decodeProvider(firstValid)
      }
    }
  }
  return decodeProvider(injected)
}
const decodeErrorShape = Schema.decodeUnknownOption(ErrorShape)
const decodeAddress = Schema.decodeUnknownOption(Address)
const decodeEvidenceHash = Schema.decodeUnknownOption(EvidenceHash)
const decodeTransactionHash = Schema.decodeUnknownOption(TransactionHash)
const decodeAccounts = Schema.decodeUnknownOption(Schema.Array(Address))
const ChainIdHex = Schema.String.check(Schema.isPattern(/^0x[0-9a-fA-F]+$/))
const decodeChainIdHex = Schema.decodeUnknownOption(ChainIdHex)

type FailureSource = 'rpc' | 'wallet'

type ErrorInspection = {
  readonly codes: ReadonlyArray<string>
  readonly text: string
}

const invalidResponse = (operation: string): ActionError => ({
  operation,
  code: 'INVALID_RESPONSE',
  message: `${operation} returned data the application could not verify. Refresh the page and check the network configuration.`,
  retryable: false,
})

const walletUnavailable = (operation: string): ActionError => ({
  operation,
  code: 'WALLET_UNAVAILABLE',
  message: `${operation} could not start because no EIP-1193 wallet was found. Install MetaMask or enable its provider, then retry.`,
  retryable: true,
})

const walletRequired = (operation: string): ActionError => ({
  operation,
  code: 'WALLET_REQUIRED',
  message: `${operation} requires a connected wallet. Connect MetaMask, then retry.`,
  retryable: true,
})

const walletAccountChanged = (operation: string): ActionError => ({
  operation,
  code: 'WALLET_ACCOUNT_CHANGED',
  message: `${operation} stopped because the wallet account changed. Select the account shown in the app, then retry.`,
  retryable: true,
})

const wrongNetwork = (operation: string): ActionError => ({
  operation,
  code: 'WRONG_NETWORK',
  message: `${operation} requires the configured network. Switch networks in MetaMask, then retry.`,
  retryable: true,
})

const userRejected = (operation: string): ActionError => ({
  operation,
  code: 'USER_REJECTED',
  message: `${operation} was rejected in MetaMask. No receipt was created. Retry when you are ready.`,
  retryable: true,
})

const rpcUnavailable = (operation: string): ActionError => ({
  operation,
  code: 'RPC_UNAVAILABLE',
  message: `${operation} could not reach the network. Check the RPC URL and connection, then retry.`,
  retryable: true,
})

const insufficientFunds = (operation: string): ActionError => ({
  operation,
  code: 'INSUFFICIENT_FUNDS',
  message: `${operation} needs more ETH for the transaction value and gas. Add funds to the connected wallet, then retry.`,
  retryable: true,
})

const gasEstimationFailed = (operation: string): ActionError => ({
  operation,
  code: 'GAS_ESTIMATION_FAILED',
  message: `${operation} could not estimate gas. Refresh the campaign and check that the action is still valid, then retry.`,
  retryable: true,
})

const walletRequestFailed = (operation: string): ActionError => ({
  operation,
  code: 'WALLET_REQUEST_FAILED',
  message: `${operation} could not complete in MetaMask. Check the wallet and network, then retry.`,
  retryable: true,
})

const contractRejected = (operation: string): ActionError => ({
  operation,
  code: 'CONTRACT_REJECTED',
  message: `${operation} was rejected by the campaign rules. Refresh the campaign and correct the request before retrying.`,
  retryable: false,
})

const networkSwitchFailed = (operation: string): ActionError => ({
  operation,
  code: 'NETWORK_SWITCH_FAILED',
  message: `${operation} could not switch MetaMask to the configured network. Select the network manually, then retry.`,
  retryable: true,
})

const receiptPending = (operation: string): ActionError => ({
  operation,
  code: 'RECEIPT_PENDING',
  message: `${operation} has no receipt yet. Retry the receipt check with the same transaction hash. Do not send this action again.`,
  retryable: true,
})

const inspectError = (cause: unknown, depth = 0): ErrorInspection =>
  Option.match(decodeErrorShape(cause), {
    onNone: () => ({ codes: [], text: '' }),
    onSome: info => {
      const nestedCause: ErrorInspection =
        depth >= 4
          ? { codes: [], text: '' }
          : inspectError(info.cause, depth + 1)
      const nestedData: ErrorInspection =
        depth >= 4
          ? { codes: [], text: '' }
          : inspectError(info.data, depth + 1)
      const nestedOriginal: ErrorInspection =
        depth >= 4
          ? { codes: [], text: '' }
          : inspectError(info.originalError, depth + 1)
      const codes = info.code === undefined ? [] : [String(info.code)]
      const text = [
        info.name ?? '',
        info.message ?? '',
        info.shortMessage ?? '',
        info.details ?? '',
        nestedCause.text,
        nestedData.text,
        nestedOriginal.text,
      ]
        .filter(value => value !== '')
        .join(' ')
      return {
        codes: [
          ...codes,
          ...nestedCause.codes,
          ...nestedData.codes,
          ...nestedOriginal.codes,
        ],
        text,
      }
    },
  })

const isMissingNetwork = (cause: unknown): boolean => {
  const { codes } = inspectError(cause)
  return codes.some(code => code === '4902')
}

/**
 * Maps a wallet or RPC failure to a stable public error without exposing provider details.
 * @param operation Safe name of the failed operation.
 * @param cause Unknown provider error.
 * @param source Boundary that returned the error.
 */
export const mapActionError = (
  operation: string,
  cause: unknown,
  source: FailureSource = 'rpc',
): ActionError => {
  const { codes, text } = inspectError(cause)
  const normalizedCodes = codes.map(code => code.toLowerCase())
  const normalizedText = text.toLowerCase()
  if (
    normalizedCodes.includes('4001') ||
    /user rejected|user denied|denied transaction/i.test(normalizedText)
  ) {
    return userRejected(operation)
  }
  if (
    normalizedCodes.includes('-32002') ||
    /already pending|request of type .* already pending/i.test(normalizedText)
  ) {
    return {
      operation,
      code: 'WALLET_REQUEST_FAILED',
      message: `${operation} is waiting on an existing MetaMask popup. Click the MetaMask extension icon to approve or cancel it, then retry.`,
      retryable: true,
    }
  }
  if (
    /nonce too low|nonce too high|invalid nonce|nonce has already been used/i.test(
      normalizedText,
    )
  ) {
    return {
      operation,
      code: 'WALLET_REQUEST_FAILED',
      message: `${operation} hit a stale MetaMask nonce after an Anvil reset. In MetaMask, open Settings > Advanced > Clear activity tab data, then retry.`,
      retryable: true,
    }
  }
  if (
    normalizedCodes.includes('insufficient_funds') ||
    /insufficient funds|insufficient balance/i.test(normalizedText)
  ) {
    return insufficientFunds(operation)
  }
  if (
    normalizedCodes.some(code => code.includes('revert')) ||
    /revert|execution reverted|contract error/i.test(normalizedText)
  ) {
    return contractRejected(operation)
  }
  if (
    normalizedCodes.some(code => code.includes('estimate_gas')) ||
    /estimate gas|gas estimation|cannot estimate gas|unpredictable_gas_limit/i.test(
      normalizedText,
    )
  ) {
    return gasEstimationFailed(operation)
  }
  return source === 'wallet'
    ? walletRequestFailed(operation)
    : rpcUnavailable(operation)
}

const rpcEffect = <A>(
  operation: string,
  run: () => Promise<A>,
  source: FailureSource = 'rpc',
): Effect.Effect<A, ActionError> =>
  Effect.tryPromise({
    try: run,
    catch: cause => {
      if (source === 'wallet' && typeof console !== 'undefined') {
        console.error('[Milestone MetaMask]', operation, cause)
      }
      return mapActionError(operation, cause, source)
    },
  })

const parseChainId = (input: unknown): Option.Option<number> =>
  Option.flatMap(decodeChainIdHex(input), value => {
    const chainId = Number(BigInt(value))
    return Number.isSafeInteger(chainId) && chainId > 0
      ? Option.some(chainId)
      : Option.none()
  })

const requireProvider = (
  operation: string,
): Effect.Effect<EIP1193Provider, ActionError> =>
  Effect.sync(() => selectInjectedProvider()).pipe(
    Effect.flatMap(maybeProvider =>
      Option.match(maybeProvider, {
        onNone: () => Effect.fail(walletUnavailable(operation)),
        onSome: provider => Effect.succeed(provider),
      }),
    ),
  )

const snapshotFromProvider = (
  provider: EIP1193Provider,
): Effect.Effect<Option.Option<WalletSnapshot>, ActionError> =>
  Effect.gen(function* () {
    const accounts = yield* rpcEffect(
      'read wallet accounts',
      () => provider.request({ method: 'eth_accounts' }),
      'wallet',
    )
    const maybeAccounts = decodeAccounts(accounts)
    if (
      Option.isNone(maybeAccounts) ||
      EffectArray.isReadonlyArrayEmpty(maybeAccounts.value)
    ) {
      return Option.none()
    }
    const maybeAccount = EffectArray.head(maybeAccounts.value)
    const chainIdValue = yield* rpcEffect(
      'read wallet chain',
      () => provider.request({ method: 'eth_chainId' }),
      'wallet',
    )
    const maybeChainId = parseChainId(chainIdValue)
    if (Option.isNone(maybeAccount) || Option.isNone(maybeChainId)) {
      return yield* Effect.fail(invalidResponse('read wallet snapshot'))
    }
    return Option.some(
      WalletSnapshot.make({
        account: maybeAccount.value,
        chainId: maybeChainId.value,
      }),
    )
  })

const walletEventStream = (
  provider: EIP1193Provider,
): Stream.Stream<WalletEvent> =>
  Stream.unwrap(
    Effect.acquireRelease(
      Effect.sync(() => {
        const listeners = new Set<(event: WalletEvent) => void>()
        const emitChange = () => {
          const event = WalletEvent.Changed()
          listeners.forEach(listener => listener(event))
        }
        provider.on('accountsChanged', emitChange)
        provider.on('chainChanged', emitChange)
        provider.on('disconnect', emitChange)
        return { emitChange, listeners }
      }),
      ({ emitChange, listeners }) =>
        Effect.sync(() => {
          listeners.clear()
          provider.removeListener('accountsChanged', emitChange)
          provider.removeListener('chainChanged', emitChange)
          provider.removeListener('disconnect', emitChange)
        }),
    ).pipe(
      Effect.map(({ listeners }) =>
        Stream.fromEventListener<WalletEvent>(
          {
            addEventListener: (_event, listener) => {
              listeners.add(listener)
            },
            removeEventListener: (_event, listener) => {
              listeners.delete(listener)
            },
          },
          'wallet-change',
        ),
      ),
    ),
  )

const connectedSnapshot = (
  operation: string,
): Effect.Effect<WalletSnapshot, ActionError> =>
  Effect.gen(function* () {
    const maybeSnapshot = yield* snapshotFromProvider(
      yield* requireProvider(operation),
    )
    return yield* Option.match(maybeSnapshot, {
      onNone: () => Effect.fail(walletRequired(operation)),
      onSome: snapshot => Effect.succeed(snapshot),
    })
  })

const summaryFromCreatedLog = (
  event: ParseEventLogsReturnType<
    typeof factoryContractAbi,
    'CampaignCreated',
    true
  >[number],
): Option.Option<CampaignSummary> =>
  Option.gen(function* () {
    const address = yield* decodeAddress(event.args.campaign)
    const creator = yield* decodeAddress(event.args.creator)
    return CampaignSummary.make({
      address,
      title: event.args.title,
      creator,
      goal: event.args.goal,
      deadline: event.args.deadline,
      creationDeposit: event.args.creationDeposit,
      deploymentBlock: event.blockNumber,
    })
  })

/**
 * Validates an RPC receipt against the transaction hash requested by the app.
 * @param requestedHash Hash returned by the wallet before receipt polling.
 * @param receipt Receipt fields returned by viem.
 */
export const parseTransactionReceipt = (
  requestedHash: typeof TransactionHash.Type,
  receipt: {
    readonly transactionHash: unknown
    readonly status: 'success' | 'reverted'
    readonly blockNumber: bigint
  },
): Effect.Effect<TransactionReceipt, ActionError> => {
  const maybeHash = decodeTransactionHash(receipt.transactionHash)
  if (
    Option.isNone(maybeHash) ||
    maybeHash.value.toLowerCase() !== requestedHash.toLowerCase()
  ) {
    return Effect.fail(invalidResponse('wait for transaction receipt'))
  }
  return receipt.status === 'success'
    ? Effect.succeed(
        TransactionReceipt.Confirmed({
          hash: maybeHash.value,
          blockNumber: receipt.blockNumber,
        }),
      )
    : Effect.succeed(
        TransactionReceipt.Reverted({
          hash: maybeHash.value,
          blockNumber: receipt.blockNumber,
        }),
      )
}

/**
 * Builds the viem implementation of the chain port.
 * @param config Validated network configuration.
 */
export const makeChainService = (config: AppConfig): ChainService => {
  const chain = defineChain({
    id: config.chainId,
    name: config.networkName,
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: { default: { http: [config.rpcUrl] } },
  })
  const publicClient: PublicClient = createPublicClient({
    chain,
    transport: http(config.rpcUrl),
  })

  const readCampaignIndex = Effect.gen(function* () {
    const block = yield* rpcEffect('read latest ledger block', () =>
      publicClient.getBlock({ blockTag: 'latest' }),
    )
    if (config.deploymentBlock > block.number) {
      return yield* Effect.fail(invalidResponse('list campaigns'))
    }
    const logGroups = yield* Effect.forEach(
      buildLogRanges(config.deploymentBlock, block.number, 2_000n),
      range =>
        rpcEffect('list campaigns', () =>
          publicClient.getLogs({
            address: config.factoryAddress,
            ...range,
          }),
        ),
      { concurrency: 4 },
    )
    const events = yield* Effect.try({
      try: () =>
        parseEventLogs({
          abi: factoryContractAbi,
          logs: EffectArray.flatMap(logGroups, logs => logs),
          eventName: 'CampaignCreated',
          strict: true,
        }),
      catch: () => invalidResponse('list campaigns'),
    })
    const summaries = yield* Option.all(events.map(summaryFromCreatedLog)).pipe(
      Option.match({
        onNone: () => Effect.fail(invalidResponse('list campaigns')),
        onSome: campaigns => Effect.succeed(campaigns),
      }),
    )
    return { block, summaries }
  })

  const listCampaigns: ChainService['listCampaigns'] = Effect.gen(function* () {
    const { block, summaries } = yield* readCampaignIndex
    return yield* Effect.forEach(
      summaries,
      summary =>
        Effect.gen(function* () {
          const { status, totalRaised } = yield* Effect.all({
            status: rpcEffect('read campaign status', () =>
              publicClient.readContract({
                address: summary.address,
                abi: campaignContractAbi,
                functionName: 'status',
                blockNumber: block.number,
              }),
            ),
            totalRaised: rpcEffect('read total raised', () =>
              publicClient.readContract({
                address: summary.address,
                abi: campaignContractAbi,
                functionName: 'totalRaised',
                blockNumber: block.number,
              }),
            ),
          })
          return yield* Option.match(campaignStatusFromNumber(status), {
            onNone: () => Effect.fail(invalidResponse('list campaigns')),
            onSome: storedStatus =>
              Effect.succeed(
                CampaignListing.make({
                  summary,
                  storedStatus,
                  totalRaised,
                  chainTimestamp: block.timestamp,
                }),
              ),
          })
        }),
      { concurrency: 8 },
    )
  })

  const getCampaignDetail: ChainService['getCampaignDetail'] = (
    campaign,
    maybeAccount,
  ) =>
    Effect.gen(function* () {
      const { block, summaries } = yield* readCampaignIndex
      const maybeSummary = EffectArray.findFirst(
        summaries,
        summary => summary.address === campaign,
      )
      if (Option.isNone(maybeSummary)) {
        return yield* Effect.fail(invalidResponse('read campaign detail'))
      }

      const reads = yield* Effect.all({
        status: rpcEffect('read campaign status', () =>
          publicClient.readContract({
            address: campaign,
            abi: campaignContractAbi,
            functionName: 'status',
            blockNumber: block.number,
          }),
        ),
        goal: rpcEffect('read campaign goal', () =>
          publicClient.readContract({
            address: campaign,
            abi: campaignContractAbi,
            functionName: 'goal',
            blockNumber: block.number,
          }),
        ),
        deadline: rpcEffect('read campaign deadline', () =>
          publicClient.readContract({
            address: campaign,
            abi: campaignContractAbi,
            functionName: 'deadline',
            blockNumber: block.number,
          }),
        ),
        challengeWindow: rpcEffect('read challenge window', () =>
          publicClient.readContract({
            address: campaign,
            abi: campaignContractAbi,
            functionName: 'challengeWindow',
            blockNumber: block.number,
          }),
        ),
        lockedDeposit: rpcEffect('read locked deposit', () =>
          publicClient.readContract({
            address: campaign,
            abi: campaignContractAbi,
            functionName: 'lockedDeposit',
            blockNumber: block.number,
          }),
        ),
        totalRaised: rpcEffect('read total raised', () =>
          publicClient.readContract({
            address: campaign,
            abi: campaignContractAbi,
            functionName: 'totalRaised',
            blockNumber: block.number,
          }),
        ),
        creatorValue: rpcEffect('read campaign creator', () =>
          publicClient.readContract({
            address: campaign,
            abi: campaignContractAbi,
            functionName: 'creator',
            blockNumber: block.number,
          }),
        ),
        milestoneCount: rpcEffect('read milestone count', () =>
          publicClient.readContract({
            address: campaign,
            abi: campaignContractAbi,
            functionName: 'milestoneCount',
            blockNumber: block.number,
          }),
        ),
        creatorWithdrawableAmount: rpcEffect('read creator credit', () =>
          publicClient.readContract({
            address: campaign,
            abi: campaignContractAbi,
            functionName: 'creatorWithdrawableAmount',
            blockNumber: block.number,
          }),
        ),
      })
      const {
        status,
        goal,
        deadline,
        challengeWindow,
        lockedDeposit,
        totalRaised,
        creatorValue,
        milestoneCount,
        creatorWithdrawableAmount,
      } = reads

      const maybeStatus = campaignStatusFromNumber(status)
      const maybeCreator = decodeAddress(creatorValue)
      if (Option.isNone(maybeStatus) || Option.isNone(maybeCreator)) {
        return yield* Effect.fail(invalidResponse('read campaign detail'))
      }

      const campaignLogGroups = yield* Effect.forEach(
        buildLogRanges(
          maybeSummary.value.deploymentBlock,
          block.number,
          2_000n,
        ),
        range =>
          rpcEffect('read campaign logs', () =>
            publicClient.getLogs({
              address: campaign,
              ...range,
            }),
          ),
        { concurrency: 4 },
      )
      const allCampaignLogs = EffectArray.flatMap(
        campaignLogGroups,
        logs => logs,
      )
      const deliveries = yield* Effect.try({
        try: () =>
          parseEventLogs({
            abi: campaignContractAbi,
            logs: allCampaignLogs,
            eventName: 'MilestoneDelivered',
            strict: true,
          }),
        catch: () => invalidResponse('read milestone delivery logs'),
      })
      const parsedActivityLogs = parseEventLogs({
        abi: campaignContractAbi,
        logs: allCampaignLogs,
        strict: true,
      })
      const formatHexShort = (value: string): string =>
        value.length > 10 ? `${value.slice(0, 6)}…${value.slice(-4)}` : value
      const activity = parsedActivityLogs
        .reduce<Array<CampaignActivityEvent>>((acc, event) => {
          const maybeTxHash = decodeTransactionHash(event.transactionHash)
          if (
            Option.isNone(maybeTxHash) ||
            event.blockNumber === null ||
            event.logIndex === null
          ) {
            return acc
          }
          const id = `${event.blockNumber.toString()}-${event.logIndex}`
          const blockNumber = event.blockNumber
          const txHash = maybeTxHash.value
          const formatMilestoneNum = (milestoneId: number): string =>
            `M${String(milestoneId + 1).padStart(2, '0')}`
          if (event.eventName === 'Contributed') {
            acc.push(
              CampaignActivityEvent.make({
                id,
                kind: 'Contributed',
                summary: `${formatEthCompact(event.args.amount)} ETH by ${formatHexShort(event.args.donor)}`,
                blockNumber,
                txHash,
              }),
            )
          } else if (event.eventName === 'MilestoneDelivered') {
            acc.push(
              CampaignActivityEvent.make({
                id,
                kind: 'Delivered',
                summary: `${formatMilestoneNum(event.args.milestoneId)} evidence anchored`,
                blockNumber,
                txHash,
              }),
            )
          } else if (event.eventName === 'MilestoneObjected') {
            acc.push(
              CampaignActivityEvent.make({
                id,
                kind: 'Objected',
                summary: `${formatMilestoneNum(event.args.milestoneId)} · ${formatEthCompact(event.args.weight)} ETH by ${formatHexShort(event.args.donor)}`,
                blockNumber,
                txHash,
              }),
            )
          } else if (event.eventName === 'MilestoneVetoed') {
            acc.push(
              CampaignActivityEvent.make({
                id,
                kind: 'Vetoed',
                summary: `${formatMilestoneNum(event.args.milestoneId)} vetoed (${formatEthCompact(event.args.objectionWeight)} ETH)`,
                blockNumber,
                txHash,
              }),
            )
          } else if (event.eventName === 'MilestoneReleased') {
            acc.push(
              CampaignActivityEvent.make({
                id,
                kind: 'Released',
                summary: `${formatMilestoneNum(event.args.milestoneId)} · ${formatEthCompact(event.args.amount)} ETH credited`,
                blockNumber,
                txHash,
              }),
            )
          } else if (event.eventName === 'CampaignActivated') {
            acc.push(
              CampaignActivityEvent.make({
                id,
                kind: 'Activated',
                summary: `Goal met (${formatEthCompact(event.args.totalRaised)} ETH)`,
                blockNumber,
                txHash,
              }),
            )
          } else if (event.eventName === 'CampaignFailed') {
            acc.push(
              CampaignActivityEvent.make({
                id,
                kind: 'Failed',
                summary: `Deadline missed (${formatEthCompact(event.args.totalRaised)} ETH)`,
                blockNumber,
                txHash,
              }),
            )
          } else if (event.eventName === 'CampaignCanceled') {
            acc.push(
              CampaignActivityEvent.make({
                id,
                kind: 'Canceled',
                summary: `${formatMilestoneNum(event.args.milestoneId)} vetoed · ${formatEthCompact(event.args.refundableTotal)} ETH refundable`,
                blockNumber,
                txHash,
              }),
            )
          } else if (event.eventName === 'CampaignCompleted') {
            acc.push(
              CampaignActivityEvent.make({
                id,
                kind: 'Completed',
                summary: `All milestones released (${formatEthCompact(event.args.totalPaidToCreator)} ETH)`,
                blockNumber,
                txHash,
              }),
            )
          } else if (event.eventName === 'RefundClaimed') {
            acc.push(
              CampaignActivityEvent.make({
                id,
                kind: 'Refunded',
                summary: `${formatEthCompact(event.args.amount)} ETH to ${formatHexShort(event.args.donor)}`,
                blockNumber,
                txHash,
              }),
            )
          } else if (event.eventName === 'Withdrawn') {
            acc.push(
              CampaignActivityEvent.make({
                id,
                kind: 'Withdrawn',
                summary: `${formatEthCompact(event.args.amount)} ETH to ${formatHexShort(event.args.payee)}`,
                blockNumber,
                txHash,
              }),
            )
          }
          return acc
        }, [])
        .reverse()
        .slice(0, 12)

      const donorContribution = yield* Option.match(maybeAccount, {
        onNone: () => Effect.succeed(0n),
        onSome: account =>
          rpcEffect('read donor contribution', () =>
            publicClient.readContract({
              address: campaign,
              abi: campaignContractAbi,
              functionName: 'contributionOf',
              args: [account],
              blockNumber: block.number,
            }),
          ),
      })

      const milestones = yield* Effect.forEach(
        EffectArray.makeBy(milestoneCount, index => index),
        milestoneId =>
          Effect.gen(function* () {
            const view = yield* rpcEffect('read milestone view', () =>
              publicClient.readContract({
                address: campaign,
                abi: campaignContractAbi,
                functionName: 'milestoneView',
                args: [milestoneId],
                blockNumber: block.number,
              }),
            )
            const [
              amount,
              deliveredAt,
              windowEndsAt,
              objectionWeight,
              quorum,
              statusValue,
            ] = view
            const maybeMilestoneStatus = milestoneStatusFromNumber(statusValue)
            const maybeDelivery = EffectArray.findFirst(
              deliveries,
              event => event.args.milestoneId === milestoneId,
            )
            const maybeEvidenceHash = Option.flatMap(maybeDelivery, event =>
              decodeEvidenceHash(event.args.evidenceHash),
            )
            const donorObjected = yield* Option.match(maybeAccount, {
              onNone: () => Effect.succeed(false),
              onSome: account =>
                rpcEffect('read donor objection', () =>
                  publicClient.readContract({
                    address: campaign,
                    abi: campaignContractAbi,
                    functionName: 'hasObjected',
                    args: [milestoneId, account],
                    blockNumber: block.number,
                  }),
                ),
            })
            if (Option.isNone(maybeMilestoneStatus)) {
              return yield* Effect.fail(invalidResponse('read milestone view'))
            }
            return Milestone.make({
              id: milestoneId,
              amount,
              status: maybeMilestoneStatus.value,
              deliveredAt: BigInt(deliveredAt),
              windowEndsAt,
              objectionWeight,
              quorum,
              maybeEvidenceHash,
              donorObjected,
            })
          }),
        { concurrency: 8 },
      )

      return CampaignDetail.make({
        summary: CampaignSummary.make({
          address: maybeSummary.value.address,
          title: maybeSummary.value.title,
          creator: maybeCreator.value,
          goal,
          deadline,
          creationDeposit: maybeSummary.value.creationDeposit,
          deploymentBlock: maybeSummary.value.deploymentBlock,
        }),
        storedStatus: maybeStatus.value,
        totalRaised,
        challengeWindow: BigInt(challengeWindow),
        lockedDeposit,
        donorContribution,
        creatorWithdrawableAmount,
        chainTimestamp: block.timestamp,
        milestones,
        activity,
      })
    })

  const getFactoryInfo: ChainService['getFactoryInfo'] = Effect.gen(
    function* () {
      const { creationDeposit, block } = yield* Effect.all({
        creationDeposit: rpcEffect('read factory deposit', () =>
          publicClient.readContract({
            address: config.factoryAddress,
            abi: factoryContractAbi,
            functionName: 'creationDeposit',
          }),
        ),
        block: rpcEffect('read latest chain time', () =>
          publicClient.getBlock({ blockTag: 'latest' }),
        ),
      })
      return FactoryInfo.make({
        creationDeposit,
        chainTimestamp: block.timestamp,
      })
    },
  )

  const submitTransaction: ChainService['submitTransaction'] = (
    intent,
    expectedAccount,
  ) =>
    Effect.gen(function* () {
      const snapshot = yield* connectedSnapshot('submit transaction')
      if (snapshot.chainId !== config.chainId) {
        return yield* Effect.fail(wrongNetwork('submit transaction'))
      }
      const provider = yield* requireProvider('submit transaction')
      const wallet = createWalletClient({
        account: snapshot.account,
        chain,
        transport: custom(provider),
      })
      const actualAccount = wallet.account?.address
      if (
        actualAccount === undefined ||
        actualAccount.toLowerCase() !== expectedAccount.toLowerCase()
      ) {
        return yield* Effect.fail(walletAccountChanged('submit transaction'))
      }
      const creationDeposit =
        intent._tag === 'CreateCampaign'
          ? yield* rpcEffect('read factory deposit', () =>
              publicClient.readContract({
                address: config.factoryAddress,
                abi: factoryContractAbi,
                functionName: 'creationDeposit',
              }),
            )
          : 0n
      const estimateGasForIntent = (): Promise<bigint> =>
        TransactionIntent.match(intent, {
          CreateCampaign: ({
            title,
            goal,
            deadline,
            challengeWindow,
            milestoneAmounts,
          }) =>
            publicClient.estimateContractGas({
              account: snapshot.account,
              address: config.factoryAddress,
              abi: factoryContractAbi,
              functionName: 'createCampaign',
              args: [
                title,
                '',
                goal,
                deadline,
                milestoneAmounts,
                Number(challengeWindow),
              ],
              value: creationDeposit,
            }),
          Contribute: ({ campaign, amount }) =>
            publicClient.estimateContractGas({
              account: snapshot.account,
              address: campaign,
              abi: campaignContractAbi,
              functionName: 'contribute',
              value: amount,
            }),
          Deliver: ({ campaign, milestoneId, evidenceHash }) =>
            publicClient.estimateContractGas({
              account: snapshot.account,
              address: campaign,
              abi: campaignContractAbi,
              functionName: 'deliver',
              args: [milestoneId, evidenceHash],
            }),
          Object: ({ campaign, milestoneId }) =>
            publicClient.estimateContractGas({
              account: snapshot.account,
              address: campaign,
              abi: campaignContractAbi,
              functionName: 'object',
              args: [milestoneId],
            }),
          Release: ({ campaign, milestoneId }) =>
            publicClient.estimateContractGas({
              account: snapshot.account,
              address: campaign,
              abi: campaignContractAbi,
              functionName: 'release',
              args: [milestoneId],
            }),
          Finalize: ({ campaign }) =>
            publicClient.estimateContractGas({
              account: snapshot.account,
              address: campaign,
              abi: campaignContractAbi,
              functionName: 'finalizeOutcome',
            }),
          ClaimRefund: ({ campaign }) =>
            publicClient.estimateContractGas({
              account: snapshot.account,
              address: campaign,
              abi: campaignContractAbi,
              functionName: 'claimRefund',
            }),
          Withdraw: ({ campaign }) =>
            publicClient.estimateContractGas({
              account: snapshot.account,
              address: campaign,
              abi: campaignContractAbi,
              functionName: 'withdraw',
            }),
        })
      const maybeEstimatedGas = yield* Effect.tryPromise({
        try: estimateGasForIntent,
        catch: cause => mapActionError('submit transaction', cause, 'rpc'),
      }).pipe(
        Effect.map(estimated => Option.some((estimated * 12n) / 10n)),
        Effect.catch(error =>
          error.code === 'CONTRACT_REJECTED' ||
          error.code === 'INSUFFICIENT_FUNDS'
            ? Effect.fail(error)
            : Effect.succeed(Option.none<bigint>()),
        ),
      )
      const gasOverride = Option.match(maybeEstimatedGas, {
        onNone: () => ({}),
        onSome: gas => ({ gas }),
      })
      const submitWrite = (): Promise<Hash> =>
        TransactionIntent.match(intent, {
          CreateCampaign: ({
            title,
            goal,
            deadline,
            challengeWindow,
            milestoneAmounts,
          }) =>
            wallet.writeContract({
              address: config.factoryAddress,
              abi: factoryContractAbi,
              functionName: 'createCampaign',
              args: [
                title,
                '',
                goal,
                deadline,
                milestoneAmounts,
                Number(challengeWindow),
              ],
              value: creationDeposit,
              ...gasOverride,
            }),
          Contribute: ({ campaign, amount }) =>
            wallet.writeContract({
              address: campaign,
              abi: campaignContractAbi,
              functionName: 'contribute',
              value: amount,
              ...gasOverride,
            }),
          Deliver: ({ campaign, milestoneId, evidenceHash }) =>
            wallet.writeContract({
              address: campaign,
              abi: campaignContractAbi,
              functionName: 'deliver',
              args: [milestoneId, evidenceHash],
              ...gasOverride,
            }),
          Object: ({ campaign, milestoneId }) =>
            wallet.writeContract({
              address: campaign,
              abi: campaignContractAbi,
              functionName: 'object',
              args: [milestoneId],
              ...gasOverride,
            }),
          Release: ({ campaign, milestoneId }) =>
            wallet.writeContract({
              address: campaign,
              abi: campaignContractAbi,
              functionName: 'release',
              args: [milestoneId],
              ...gasOverride,
            }),
          Finalize: ({ campaign }) =>
            wallet.writeContract({
              address: campaign,
              abi: campaignContractAbi,
              functionName: 'finalizeOutcome',
              ...gasOverride,
            }),
          ClaimRefund: ({ campaign }) =>
            wallet.writeContract({
              address: campaign,
              abi: campaignContractAbi,
              functionName: 'claimRefund',
              ...gasOverride,
            }),
          Withdraw: ({ campaign }) =>
            wallet.writeContract({
              address: campaign,
              abi: campaignContractAbi,
              functionName: 'withdraw',
              ...gasOverride,
            }),
        })
      const hash = yield* rpcEffect('submit transaction', submitWrite, 'wallet')
      return yield* Option.match(decodeTransactionHash(hash), {
        onNone: () => Effect.fail(invalidResponse('submit transaction')),
        onSome: value => Effect.succeed(value),
      })
    })

  const waitForReceipt: ChainService['waitForReceipt'] = hash =>
    Effect.gen(function* () {
      const isLocalAnvil = config.chainId === 31337
      if (isLocalAnvil) {
        const maybeExistingReceipt = yield* Effect.tryPromise({
          try: () => publicClient.getTransactionReceipt({ hash }),
          catch: () => undefined,
        }).pipe(
          Effect.map(receipt => Option.some(receipt)),
          Effect.catch(() => Effect.succeed(Option.none())),
        )
        if (Option.isSome(maybeExistingReceipt)) {
          return yield* parseTransactionReceipt(
            hash,
            maybeExistingReceipt.value,
          )
        }
        const maybePendingTx = yield* Effect.tryPromise({
          try: () => publicClient.getTransaction({ hash }),
          catch: () => undefined,
        }).pipe(
          Effect.map(tx => Option.some(tx)),
          Effect.catch(() => Effect.succeed(Option.none())),
        )
        if (
          Option.isSome(maybePendingTx) &&
          maybePendingTx.value.blockNumber === null
        ) {
          const tx = maybePendingTx.value
          const maybeExpectedNonce = yield* Effect.tryPromise({
            try: () =>
              publicClient.getTransactionCount({
                address: tx.from,
                blockTag: 'latest',
              }),
            catch: () => undefined,
          }).pipe(
            Effect.map(nonce => Option.some(nonce)),
            Effect.catch(() => Effect.succeed(Option.none())),
          )
          if (
            Option.isSome(maybeExpectedNonce) &&
            tx.nonce > maybeExpectedNonce.value
          ) {
            const anvilClient = createTestClient({
              chain,
              mode: 'anvil',
              transport: http(config.rpcUrl),
            })
            yield* Effect.tryPromise({
              try: () => anvilClient.dropTransaction({ hash }),
              catch: () => undefined,
            }).pipe(Effect.ignore)
            return yield* Effect.fail<ActionError>({
              operation: 'wait for transaction receipt',
              code: 'WALLET_REQUEST_FAILED',
              message: `MetaMask submitted nonce #${tx.nonce}, but local Anvil expects nonce #${maybeExpectedNonce.value} (likely after an Anvil reset). The queued transaction was dropped from Anvil. In MetaMask, open Settings > Advanced > Clear activity tab data, then retry.`,
              retryable: true,
            })
          }
        }
      }
      const receipt = yield* Effect.tryPromise({
        try: () =>
          publicClient.waitForTransactionReceipt({
            hash,
            pollingInterval: isLocalAnvil ? 250 : 2_000,
            timeout: isLocalAnvil ? 20_000 : 300_000,
          }),
        catch: (cause: unknown): ActionError =>
          /timed out|timeout|not found/i.test(inspectError(cause).text)
            ? receiptPending('wait for transaction receipt')
            : mapActionError('wait for transaction receipt', cause, 'rpc'),
      })
      return yield* parseTransactionReceipt(hash, receipt)
    })

  return {
    readWallet: Effect.sync(() => selectInjectedProvider()).pipe(
      Effect.flatMap(maybeProvider =>
        Option.match(maybeProvider, {
          onNone: () => Effect.succeed(Option.none()),
          onSome: snapshotFromProvider,
        }),
      ),
    ),
    connectWallet: Effect.gen(function* () {
      const provider = yield* requireProvider('connect MetaMask')
      yield* rpcEffect(
        'connect MetaMask',
        () => provider.request({ method: 'eth_requestAccounts' }),
        'wallet',
      )
      const maybeSnapshot = yield* snapshotFromProvider(provider)
      return yield* Option.match(maybeSnapshot, {
        onNone: () => Effect.fail(walletRequired('connect MetaMask')),
        onSome: snapshot => Effect.succeed(snapshot),
      })
    }),
    switchNetwork: Effect.gen(function* () {
      const provider = yield* requireProvider('switch MetaMask network')
      const chainIdHex = `0x${config.chainId.toString(16)}`
      yield* rpcEffect(
        'switch MetaMask network',
        async () => {
          try {
            const currentChain = await provider.request({
              method: 'eth_chainId',
            })
            if (
              typeof currentChain !== 'string' ||
              currentChain.toLowerCase() !== chainIdHex.toLowerCase()
            ) {
              await provider.request({
                method: 'wallet_switchEthereumChain',
                params: [{ chainId: chainIdHex }],
              })
            }
          } catch (cause) {
            if (!isMissingNetwork(cause)) {
              throw cause
            }
            await provider.request({
              method: 'wallet_addEthereumChain',
              params: [
                {
                  chainId: chainIdHex,
                  chainName: config.networkName,
                  nativeCurrency: {
                    name: 'Ether',
                    symbol: 'ETH',
                    decimals: 18,
                  },
                  rpcUrls: [config.rpcUrl],
                },
              ],
            })
            const currentChain = await provider.request({
              method: 'eth_chainId',
            })
            if (
              typeof currentChain !== 'string' ||
              currentChain.toLowerCase() !== chainIdHex.toLowerCase()
            ) {
              await provider.request({
                method: 'wallet_switchEthereumChain',
                params: [{ chainId: chainIdHex }],
              })
            }
          }
        },
        'wallet',
      ).pipe(
        Effect.catch(error =>
          error.code === 'USER_REJECTED'
            ? Effect.fail(error)
            : Effect.fail(networkSwitchFailed('switch MetaMask network')),
        ),
      )
      const maybeSnapshot = yield* snapshotFromProvider(provider)
      return yield* Option.match(maybeSnapshot, {
        onNone: () => Effect.fail(walletRequired('switch MetaMask network')),
        onSome: snapshot => Effect.succeed(snapshot),
      })
    }),
    walletEvents: Effect.sync(() => selectInjectedProvider()).pipe(
      Effect.map(maybeProvider =>
        Option.match(maybeProvider, {
          onNone: () => Stream.empty,
          onSome: walletEventStream,
        }),
      ),
      Stream.unwrap,
    ),
    getFactoryInfo,
    listCampaigns,
    getCampaignDetail,
    submitTransaction,
    waitForReceipt,
    hashEvidenceText: input =>
      Effect.sync(() => EvidenceHash.make(keccak256(stringToBytes(input)))),
  }
}

/**
 * Builds the app-wide Effect layer for the viem chain adapter.
 * @param config Validated network configuration.
 */
export const chainServiceLayer = (
  config: AppConfig,
): Layer.Layer<ChainService> =>
  Layer.succeed(ChainService, makeChainService(config))
