import { Context, Effect, Option, Stream } from 'effect'

import {
  type ActionError,
  Address,
  type CampaignDetail,
  type CampaignListing,
  EvidenceHash,
  type FactoryInfo,
  TransactionHash,
  type TransactionIntent,
  type TransactionReceipt,
  type WalletEvent,
  type WalletSnapshot,
} from './model'

type CampaignAddress = typeof Address.Type
type DeliveryEvidenceHash = typeof EvidenceHash.Type
type SubmittedTransactionHash = typeof TransactionHash.Type

/** Application port for wallet, RPC, and contract operations. */
export interface ChainService {
  readonly readWallet: Effect.Effect<Option.Option<WalletSnapshot>, ActionError>
  readonly connectWallet: Effect.Effect<WalletSnapshot, ActionError>
  readonly switchNetwork: Effect.Effect<WalletSnapshot, ActionError>
  readonly walletEvents: Stream.Stream<WalletEvent>
  readonly getFactoryInfo: Effect.Effect<FactoryInfo, ActionError>
  readonly listCampaigns: Effect.Effect<
    ReadonlyArray<CampaignListing>,
    ActionError
  >
  readonly getCampaignDetail: (
    campaign: CampaignAddress,
    maybeAccount: Option.Option<CampaignAddress>,
  ) => Effect.Effect<CampaignDetail, ActionError>
  readonly submitTransaction: (
    intent: TransactionIntent,
    expectedAccount: CampaignAddress,
  ) => Effect.Effect<SubmittedTransactionHash, ActionError>
  readonly waitForReceipt: (
    hash: SubmittedTransactionHash,
  ) => Effect.Effect<TransactionReceipt, ActionError>
  readonly hashEvidenceText: (
    input: string,
  ) => Effect.Effect<DeliveryEvidenceHash>
}

/** Effect service key for the single chain provider boundary. */
export const ChainService = Context.Service<ChainService>('ChainService')
