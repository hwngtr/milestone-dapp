import { Option, Schema } from 'effect'
import { modifyFields } from 'foldkit/struct'

import type { AppConfig } from './config'
import { init } from './main'
import {
  Address,
  CampaignDetail,
  CampaignDetailState,
  CampaignListState,
  CampaignListing,
  CampaignStatus,
  CampaignSummary,
  EvidenceHash,
  FactoryInfo,
  FactoryInfoState,
  Milestone,
  MilestoneStatus,
  type Model,
  TransactionHash,
  TransactionIntent,
  TransactionState,
  WalletSnapshot,
  WalletState,
} from './model'

const decodeAddress = Schema.decodeUnknownSync(Address)
const decodeEvidenceHash = Schema.decodeUnknownSync(EvidenceHash)
const decodeTransactionHash = Schema.decodeUnknownSync(TransactionHash)

const evidenceHash = decodeEvidenceHash(`0x${'ab'.repeat(32)}`)
const secondEvidenceHash = decodeEvidenceHash(`0x${'ef'.repeat(32)}`)
const otherCampaignAddress = decodeAddress(
  '0x5555555555555555555555555555555555555555',
)

const testConfig: AppConfig = {
  rpcUrl: 'http://127.0.0.1:8545',
  chainId: 31337,
  factoryAddress: decodeAddress('0x1111111111111111111111111111111111111111'),
  deploymentBlock: 0n,
  networkName: 'Anvil',
}

const factoryInfo = FactoryInfo.make({
  creationDeposit: 100_000_000_000_000_000n,
  chainTimestamp: 1_700_000_000n,
})

const campaignSummary = CampaignSummary.make({
  address: decodeAddress('0x4444444444444444444444444444444444444444'),
  title: 'Neighborhood tool library',
  creator: decodeAddress('0x5FbDB2315678afecb367f032d93F642f64180aa3'),
  goal: 10_000_000_000_000_000_000n,
  deadline: factoryInfo.chainTimestamp + 604_800n,
  creationDeposit: factoryInfo.creationDeposit,
  deploymentBlock: 0n,
})

const fundingDetail = CampaignDetail.make({
  summary: campaignSummary,
  storedStatus: CampaignStatus.Funding(),
  totalRaised: 4_000_000_000_000_000_000n,
  challengeWindow: 432_000n,
  lockedDeposit: factoryInfo.creationDeposit,
  donorContribution: 1_000_000_000_000_000_000n,
  creatorWithdrawableAmount: 0n,
  chainTimestamp: factoryInfo.chainTimestamp,
  milestones: [
    Milestone.make({
      id: 0,
      amount: 4_000_000_000_000_000_000n,
      status: MilestoneStatus.Pending(),
      deliveredAt: 0n,
      windowEndsAt: 0n,
      objectionWeight: 0n,
      quorum: 3_000_000_000_000_000_001n,
      maybeEvidenceHash: Option.none(),
      donorObjected: false,
    }),
    Milestone.make({
      id: 1,
      amount: 3_000_000_000_000_000_000n,
      status: MilestoneStatus.Pending(),
      deliveredAt: 0n,
      windowEndsAt: 0n,
      objectionWeight: 0n,
      quorum: 3_000_000_000_000_000_001n,
      maybeEvidenceHash: Option.none(),
      donorObjected: false,
    }),
    Milestone.make({
      id: 2,
      amount: 3_000_000_000_000_000_000n,
      status: MilestoneStatus.Pending(),
      deliveredAt: 0n,
      windowEndsAt: 0n,
      objectionWeight: 0n,
      quorum: 3_000_000_000_000_000_001n,
      maybeEvidenceHash: Option.none(),
      donorObjected: false,
    }),
  ],
  activity: [],
})

const activeDetail = CampaignDetail.make({
  summary: campaignSummary,
  storedStatus: CampaignStatus.Active(),
  totalRaised: campaignSummary.goal,
  challengeWindow: 432_000n,
  lockedDeposit: factoryInfo.creationDeposit,
  donorContribution: 1_000_000_000_000_000_000n,
  creatorWithdrawableAmount: 0n,
  chainTimestamp: factoryInfo.chainTimestamp,
  milestones: [
    Milestone.make({
      id: 0,
      amount: 4_000_000_000_000_000_000n,
      status: MilestoneStatus.Pending(),
      deliveredAt: 0n,
      windowEndsAt: 0n,
      objectionWeight: 0n,
      quorum: 5_000_000_000_000_000_001n,
      maybeEvidenceHash: Option.none(),
      donorObjected: false,
    }),
    Milestone.make({
      id: 1,
      amount: 3_000_000_000_000_000_000n,
      status: MilestoneStatus.ChallengeWindow(),
      deliveredAt: factoryInfo.chainTimestamp - 500_000n,
      windowEndsAt: factoryInfo.chainTimestamp - 68_000n,
      objectionWeight: 1_000_000_000_000_000_000n,
      quorum: 5_000_000_000_000_000_001n,
      maybeEvidenceHash: Option.some(evidenceHash),
      donorObjected: false,
    }),
    Milestone.make({
      id: 2,
      amount: 3_000_000_000_000_000_000n,
      status: MilestoneStatus.Pending(),
      deliveredAt: 0n,
      windowEndsAt: 0n,
      objectionWeight: 0n,
      quorum: 5_000_000_000_000_000_001n,
      maybeEvidenceHash: Option.none(),
      donorObjected: false,
    }),
  ],
  activity: [],
})

const failedDetail = CampaignDetail.make({
  summary: campaignSummary,
  storedStatus: CampaignStatus.Failed(),
  totalRaised: 4_000_000_000_000_000_000n,
  challengeWindow: 432_000n,
  lockedDeposit: factoryInfo.creationDeposit,
  donorContribution: 1_000_000_000_000_000_000n,
  creatorWithdrawableAmount: 0n,
  chainTimestamp: campaignSummary.deadline,
  milestones: fundingDetail.milestones,
  activity: [],
})

const canceledDetail = modifyFields(activeDetail, {
  storedStatus: () => CampaignStatus.Canceled(),
  milestones: milestones =>
    milestones.map(milestone => {
      if (milestone.id === 1) {
        return modifyFields(milestone, {
          windowEndsAt: () => factoryInfo.chainTimestamp + 100n,
        })
      }
      if (milestone.id === 2) {
        return modifyFields(milestone, {
          status: () => MilestoneStatus.ChallengeWindow(),
          deliveredAt: () => factoryInfo.chainTimestamp - 500_000n,
          windowEndsAt: () => factoryInfo.chainTimestamp - 68_000n,
          objectionWeight: () => 1_000_000_000_000_000_000n,
          quorum: () => 5_000_000_000_000_000_001n,
          maybeEvidenceHash: () => Option.some(secondEvidenceHash),
        })
      }
      return milestone
    }),
})

const campaignListing = CampaignListing.make({
  summary: campaignSummary,
  storedStatus: fundingDetail.storedStatus,
  totalRaised: fundingDetail.totalRaised,
  chainTimestamp: fundingDetail.chainTimestamp,
})

const donorSnapshot = WalletSnapshot.make({
  account: decodeAddress('0x3333333333333333333333333333333333333333'),
  chainId: testConfig.chainId,
})

const creatorSnapshot = WalletSnapshot.make({
  account: decodeAddress(campaignSummary.creator.toLowerCase()),
  chainId: testConfig.chainId,
})

const initialModel = init(testConfig).model
const connectedModel: Model = modifyFields(initialModel, {
  wallet: () => WalletState.Connected(donorSnapshot),
  factoryInfo: () => FactoryInfoState.Ready({ info: factoryInfo }),
  campaigns: () => CampaignListState.Ready({ campaigns: [campaignListing] }),
})

const fundingModel: Model = modifyFields(connectedModel, {
  maybeSelectedAddress: () => Option.some(campaignSummary.address),
  campaignDetail: () => CampaignDetailState.Ready({ detail: fundingDetail }),
})

const creatorModel: Model = modifyFields(connectedModel, {
  wallet: () => WalletState.Connected(creatorSnapshot),
  maybeSelectedAddress: () => Option.some(campaignSummary.address),
  campaignDetail: () => CampaignDetailState.Ready({ detail: activeDetail }),
})

const failedModel: Model = modifyFields(connectedModel, {
  maybeSelectedAddress: () => Option.some(campaignSummary.address),
  campaignDetail: () => CampaignDetailState.Ready({ detail: failedDetail }),
})

const canceledModel: Model = modifyFields(connectedModel, {
  maybeSelectedAddress: () => Option.some(campaignSummary.address),
  campaignDetail: () => CampaignDetailState.Ready({ detail: canceledDetail }),
})

const pendingIntent = TransactionIntent.Contribute({
  campaign: campaignSummary.address,
  amount: 1_000_000_000_000_000_000n,
})

const pendingModel: Model = modifyFields(fundingModel, {
  transaction: () =>
    TransactionState.Pending({
      intent: pendingIntent,
      hash: decodeTransactionHash(`0x${'cd'.repeat(32)}`),
    }),
})

/** Shared domain values for Story and Scene tests of the real application. */
export const testData = {
  config: testConfig,
  factoryInfo,
  campaignSummary,
  campaignListing,
  fundingDetail,
  activeDetail,
  failedDetail,
  canceledDetail,
  donorSnapshot,
  creatorSnapshot,
  otherCampaignAddress,
  evidenceHash,
  secondEvidenceHash,
  transactionHash: decodeTransactionHash(`0x${'cd'.repeat(32)}`),
  pendingIntent,
  initialModel,
  connectedModel,
  fundingModel,
  creatorModel,
  failedModel,
  canceledModel,
  pendingModel,
}
