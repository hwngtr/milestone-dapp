import { Schema } from 'effect'
import { defineMessageUnion } from 'foldkit/message'

import {
  ActionError,
  CampaignDetail,
  CampaignSummary,
  FactoryInfo,
  TransactionHash,
  TransactionIntent,
  TransactionReceipt,
  WalletSnapshot,
} from './model'
import { Address } from './model'

/** Root Message union for wallet, reads, forms, and transaction facts. */
export const Message = defineMessageUnion({
  ClickedConnectWallet: {},
  ClickedSwitchNetwork: {},
  WalletChanged: {},
  CompletedReadWallet: { maybeSnapshot: Schema.Option(WalletSnapshot) },
  FailedReadWallet: { error: ActionError },
  CompletedConnectWallet: { snapshot: WalletSnapshot },
  FailedConnectWallet: { error: ActionError },
  CompletedSwitchNetwork: { snapshot: WalletSnapshot },
  FailedSwitchNetwork: { error: ActionError },
  ClickedRefreshCampaigns: {},
  CompletedLoadCampaigns: { campaigns: Schema.Array(CampaignSummary) },
  FailedLoadCampaigns: { error: ActionError },
  SelectedCampaign: { address: Address },
  ClickedCloseCampaign: {},
  CompletedLoadCampaignDetail: {
    address: Address,
    requestId: Schema.Number,
    detail: CampaignDetail,
  },
  FailedLoadCampaignDetail: {
    address: Address,
    requestId: Schema.Number,
    error: ActionError,
  },
  UpdatedCreateTitle: { value: Schema.String },
  UpdatedCreateGoal: { value: Schema.String },
  UpdatedCreateDeadline: { value: Schema.String },
  UpdatedCreateChallengeWindow: { value: Schema.String },
  UpdatedCreateMilestones: { value: Schema.String },
  SubmittedCreateCampaign: {},
  UpdatedContribution: { value: Schema.String },
  SubmittedContribution: { campaign: Address },
  UpdatedEvidence: { milestoneId: Schema.Number, value: Schema.String },
  SubmittedDeliver: { campaign: Address, milestoneId: Schema.Number },
  ClickedObject: { campaign: Address, milestoneId: Schema.Number },
  ClickedRelease: { campaign: Address, milestoneId: Schema.Number },
  ClickedFinalize: { campaign: Address },
  ClickedClaimRefund: { campaign: Address },
  ClickedWithdraw: { campaign: Address },
  CompletedLoadFactoryInfo: { info: FactoryInfo },
  FailedLoadFactoryInfo: { error: ActionError },
  CompletedSubmitTransaction: {
    intent: TransactionIntent,
    hash: TransactionHash,
  },
  FailedSubmitTransaction: { intent: TransactionIntent, error: ActionError },
  CompletedWaitForReceipt: {
    intent: TransactionIntent,
    receipt: TransactionReceipt,
  },
  FailedWaitForReceipt: {
    intent: TransactionIntent,
    hash: TransactionHash,
    error: ActionError,
  },
  ClickedRetryReceipt: {},
  DismissedTransactionFeedback: {},
})
/** Discriminated facts accepted by the root reducer. */
export type Message = typeof Message.Type
