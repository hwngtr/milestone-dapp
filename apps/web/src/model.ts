import { Schema } from 'effect'
import { defineTaggedUnion } from 'foldkit/schema'

const HexBody = Schema.String.check(Schema.isPattern(/^[0-9a-fA-F]+$/))

/** Validated 20-byte Ethereum address used by the domain model. */
export const Address = Schema.TemplateLiteral(['0x', HexBody])
  .check(Schema.isBetweenLength(42, 42))
  .pipe(Schema.brand('Address'))

/** Validated 32-byte evidence hash anchored by a delivery event. */
export const EvidenceHash = Schema.TemplateLiteral(['0x', HexBody])
  .check(Schema.isBetweenLength(66, 66))
  .pipe(Schema.brand('EvidenceHash'))

/** Validated transaction hash returned by the wallet. */
export const TransactionHash = Schema.TemplateLiteral(['0x', HexBody])
  .check(Schema.isBetweenLength(66, 66))
  .pipe(Schema.brand('TransactionHash'))

/** Stable public failure codes produced by wallet and RPC boundaries. */
export const ActionError = Schema.Struct({
  operation: Schema.String,
  code: Schema.Literals([
    'WALLET_UNAVAILABLE',
    'WALLET_REQUIRED',
    'WALLET_ACCOUNT_CHANGED',
    'USER_REJECTED',
    'WRONG_NETWORK',
    'NETWORK_SWITCH_FAILED',
    'RPC_UNAVAILABLE',
    'INSUFFICIENT_FUNDS',
    'GAS_ESTIMATION_FAILED',
    'WALLET_REQUEST_FAILED',
    'CONTRACT_REJECTED',
    'INVALID_RESPONSE',
    'RECEIPT_PENDING',
  ]),
  message: Schema.String,
  retryable: Schema.Boolean,
})
/** Safe wallet or RPC failure shown to the user. */
export type ActionError = typeof ActionError.Type

/** Stable clipboard failure with corrective action for the user. */
export const CopyError = Schema.Struct({
  operation: Schema.Literals(['copy value to clipboard']),
  code: Schema.Literals(['CLIPBOARD_UNAVAILABLE', 'CLIPBOARD_WRITE_FAILED']),
  message: Schema.String,
  retryable: Schema.Boolean,
})
/** Typed clipboard failure shown beside the requested value. */
export type CopyError = typeof CopyError.Type

/** Account and chain snapshot read from the injected wallet. */
export const WalletSnapshot = Schema.Struct({
  account: Address,
  chainId: Schema.Number,
})
/** Parsed wallet account and chain identity. */
export type WalletSnapshot = typeof WalletSnapshot.Type

/** Wallet connection states owned by the root Model. */
export const WalletState = defineTaggedUnion({
  Disconnected: {},
  Connecting: {},
  Connected: { account: Address, chainId: Schema.Number },
  WrongNetwork: {
    account: Address,
    chainId: Schema.Number,
    expectedChainId: Schema.Number,
  },
  Failed: { error: ActionError },
})
/** Discriminated wallet state rendered by the application shell. */
export type WalletState = typeof WalletState.Type

/** Campaign status values stored by the contract. */
export const CampaignStatus = defineTaggedUnion({
  Funding: {},
  Failed: {},
  Active: {},
  Canceled: {},
  Completed: {},
})
/** Stored campaign lifecycle status. */
export type CampaignStatus = typeof CampaignStatus.Type

/** Milestone status values stored by the contract. */
export const MilestoneStatus = defineTaggedUnion({
  Pending: {},
  ChallengeWindow: {},
  Vetoed: {},
  Released: {},
})
/** Stored milestone lifecycle status. */
export type MilestoneStatus = typeof MilestoneStatus.Type

/** Campaign summary reconstructed from a CampaignCreated event. */
export const CampaignSummary = Schema.Struct({
  address: Address,
  title: Schema.String,
  creator: Address,
  goal: Schema.BigIntFromString,
  deadline: Schema.BigIntFromString,
  creationDeposit: Schema.BigIntFromString,
  deploymentBlock: Schema.BigIntFromString,
})
/** Event-derived campaign list row. */
export type CampaignSummary = typeof CampaignSummary.Type

/** One milestone assembled from getters, views, and delivery logs. */
export const Milestone = Schema.Struct({
  id: Schema.Number,
  amount: Schema.BigIntFromString,
  status: MilestoneStatus,
  deliveredAt: Schema.BigIntFromString,
  windowEndsAt: Schema.BigIntFromString,
  objectionWeight: Schema.BigIntFromString,
  quorum: Schema.BigIntFromString,
  maybeEvidenceHash: Schema.Option(EvidenceHash),
  donorObjected: Schema.Boolean,
})
/** Complete milestone data rendered in campaign detail. */
export type Milestone = typeof Milestone.Type

/** One decoded on-chain event belonging to a campaign's activity ledger. */
export const CampaignActivityEvent = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals([
    'Contributed',
    'Delivered',
    'Objected',
    'Vetoed',
    'Released',
    'Activated',
    'Failed',
    'Canceled',
    'Completed',
    'Refunded',
    'Withdrawn',
  ]),
  summary: Schema.String,
  blockNumber: Schema.BigIntFromString,
  txHash: TransactionHash,
})
/** Decoded on-chain campaign lifecycle event. */
export type CampaignActivityEvent = typeof CampaignActivityEvent.Type

/** Campaign detail assembled at the latest chain block. */
export const CampaignDetail = Schema.Struct({
  summary: CampaignSummary,
  storedStatus: CampaignStatus,
  totalRaised: Schema.BigIntFromString,
  challengeWindow: Schema.BigIntFromString,
  lockedDeposit: Schema.BigIntFromString,
  donorContribution: Schema.BigIntFromString,
  creatorWithdrawableAmount: Schema.BigIntFromString,
  chainTimestamp: Schema.BigIntFromString,
  milestones: Schema.Array(Milestone),
  activity: Schema.Array(CampaignActivityEvent),
})
/** Chain-backed campaign detail with the timestamp used for status derivation. */
export type CampaignDetail = typeof CampaignDetail.Type

/** Campaign list row with lifecycle and funding read at one chain block. */
export const CampaignListing = Schema.Struct({
  summary: CampaignSummary,
  storedStatus: CampaignStatus,
  totalRaised: Schema.BigIntFromString,
  chainTimestamp: Schema.BigIntFromString,
})
/** Ledger row data used to derive status and funding progress. */
export type CampaignListing = typeof CampaignListing.Type

/** Factory deposit and chain time loaded before campaign creation. */
export const FactoryInfo = Schema.Struct({
  creationDeposit: Schema.BigIntFromString,
  chainTimestamp: Schema.BigIntFromString,
})
/** Network context needed to validate and submit campaign creation. */
export type FactoryInfo = typeof FactoryInfo.Type

/** Tracks whether factory deposit and chain time are ready for campaign creation. */
export const FactoryInfoState = defineTaggedUnion({
  Loading: {},
  Ready: { info: FactoryInfo },
  Failed: { error: ActionError },
})
/** Factory read state owned by the root Model. */
export type FactoryInfoState = typeof FactoryInfoState.Type

/** Validation failure attached to one form field. */
export const FormError = Schema.Struct({
  field: Schema.Literals([
    'title',
    'goal',
    'deadline',
    'challengeWindow',
    'milestones',
    'contribution',
    'evidence',
    'form',
  ]),
  message: Schema.String,
})
/** Caller-correctable form validation failure. */
export type FormError = typeof FormError.Type

/** Editable evidence value and validation error for one milestone. */
export const EvidenceDraft = Schema.Struct({
  milestoneId: Schema.Number,
  value: Schema.String,
  maybeError: Schema.Option(FormError),
})
/** Root-owned evidence draft keyed by milestone ID. */
export type EvidenceDraft = typeof EvidenceDraft.Type

/** Unit for the campaign creation challenge-window input. */
export const ChallengeWindowUnit = Schema.Literals(['days', 'minutes'])
/** Selected challenge-window input unit. */
export type ChallengeWindowUnit = typeof ChallengeWindowUnit.Type

/** Editable campaign creation form. */
export const CreateForm = Schema.Struct({
  title: Schema.String,
  goalEth: Schema.String,
  deadline: Schema.String,
  challengeWindowDays: Schema.String,
  challengeWindowUnit: ChallengeWindowUnit,
  milestoneAmountsEth: Schema.String,
  maybeError: Schema.Option(FormError),
})
/** Root-owned campaign creation form values. */
export type CreateForm = typeof CreateForm.Type

/** One requested contract write. */
export const TransactionIntent = defineTaggedUnion({
  CreateCampaign: {
    title: Schema.String,
    goal: Schema.BigIntFromString,
    deadline: Schema.BigIntFromString,
    challengeWindow: Schema.BigIntFromString,
    milestoneAmounts: Schema.Array(Schema.BigIntFromString),
  },
  Contribute: { campaign: Address, amount: Schema.BigIntFromString },
  Deliver: {
    campaign: Address,
    milestoneId: Schema.Number,
    evidenceHash: EvidenceHash,
  },
  Object: { campaign: Address, milestoneId: Schema.Number },
  Release: { campaign: Address, milestoneId: Schema.Number },
  Finalize: { campaign: Address },
  ClaimRefund: { campaign: Address },
  Withdraw: { campaign: Address },
})
/** Validated intent for one wallet transaction. */
export type TransactionIntent = typeof TransactionIntent.Type

/** Result of validating the campaign creation form. */
export const CreateCampaignValidation = defineTaggedUnion({
  Valid: { intent: TransactionIntent.CreateCampaign },
  Invalid: { error: FormError },
})
/** Validated creation intent or a caller-correctable form error. */
export type CreateCampaignValidation = typeof CreateCampaignValidation.Type

/** Receipt returned only after viem observes transaction inclusion. */
export const TransactionReceipt = defineTaggedUnion({
  Confirmed: { hash: TransactionHash, blockNumber: Schema.BigIntFromString },
  Reverted: { hash: TransactionHash, blockNumber: Schema.BigIntFromString },
})
/** Confirmed or reverted transaction receipt. */
export type TransactionReceipt = typeof TransactionReceipt.Type

/** Transaction feedback states owned by the root Model. */
export const TransactionState = defineTaggedUnion({
  Idle: {},
  Signing: { intent: TransactionIntent, expectedAccount: Address },
  Pending: { intent: TransactionIntent, hash: TransactionHash },
  ReceiptUnknown: {
    intent: TransactionIntent,
    hash: TransactionHash,
    error: ActionError,
  },
  Confirmed: {
    intent: TransactionIntent,
    hash: TransactionHash,
    blockNumber: Schema.BigIntFromString,
  },
  Reverted: {
    intent: TransactionIntent,
    hash: TransactionHash,
    blockNumber: Schema.BigIntFromString,
  },
  WalletRejected: { intent: TransactionIntent, error: ActionError },
  Failed: { intent: TransactionIntent, error: ActionError },
})
/** Discriminated transaction state rendered as feedback. */
export type TransactionState = typeof TransactionState.Type

/** Wallet change facts emitted by the provider adapter. */
export const WalletEvent = defineTaggedUnion({
  Changed: {},
})
/** Provider event that requires a fresh wallet snapshot. */
export type WalletEvent = typeof WalletEvent.Type

/** Campaign list load states owned by the root Model. */
export const CampaignListState = defineTaggedUnion({
  Idle: {},
  Loading: {},
  Ready: { campaigns: Schema.Array(CampaignListing) },
  Failed: { error: ActionError },
})
/** Discriminated campaign list load state. */
export type CampaignListState = typeof CampaignListState.Type

/** Selected campaign load states owned by the root Model. */
export const CampaignDetailState = defineTaggedUnion({
  Idle: {},
  Loading: {},
  Ready: { detail: CampaignDetail },
  Failed: { error: ActionError },
})
/** Discriminated campaign detail load state. */
export type CampaignDetailState = typeof CampaignDetailState.Type

/** Active surface palette theme (`dark` Effect monochrome or `paper` Riso). */
export const SurfaceTheme = Schema.Literals(['dark', 'paper'])
/** Active surface palette theme. */
export type SurfaceTheme = typeof SurfaceTheme.Type

/** Motion preference (`auto` follows OS reduced-motion, `full` enables all motion, `reduced` keeps gentle fades). */
export const MotionPreference = Schema.Literals(['auto', 'full', 'reduced'])
/** User-selected motion preference. */
export type MotionPreference = typeof MotionPreference.Type

/** Step identifier in the animated Campaign.sol proof walkthrough. */
export const ProofStepId = Schema.Literals([
  'contribute',
  'sync',
  'deliver',
  'object',
  'release',
  'payout',
])
/** Step identifier for the Solidity proof drawer. */
export type ProofStepId = typeof ProofStepId.Type

/** Copy result tied to one UI target. */
export const CopyFeedback = defineTaggedUnion({
  Succeeded: { targetId: Schema.String, label: Schema.String },
  Failed: { targetId: Schema.String, label: Schema.String, error: CopyError },
})
/** Transient copy confirmation or corrective failure feedback. */
export type CopyFeedback = typeof CopyFeedback.Type

/** Editable plaintext evidence note used to derive a keccak256 hash. */
export const EvidenceNoteDraft = Schema.Struct({
  milestoneId: Schema.Number,
  note: Schema.String,
})
/** Plaintext evidence note keyed by milestone ID. */
export type EvidenceNoteDraft = typeof EvidenceNoteDraft.Type

/** Root application Model encoded safely for Foldkit DevTools. */
export const Model = Schema.Struct({
  networkName: Schema.String,
  expectedChainId: Schema.Number,
  factoryAddress: Address,
  deploymentBlock: Schema.BigIntFromString,
  wallet: WalletState,
  walletRequestId: Schema.Number,
  campaigns: CampaignListState,
  campaignRequestId: Schema.Number,
  factoryInfo: FactoryInfoState,
  factoryInfoRequestId: Schema.Number,
  maybeSelectedAddress: Schema.Option(Address),
  detailRequestId: Schema.Number,
  campaignDetail: CampaignDetailState,
  createForm: CreateForm,
  contributionInput: Schema.String,
  maybeContributionError: Schema.Option(FormError),
  evidenceDrafts: Schema.Array(EvidenceDraft),
  transaction: TransactionState,
  transactionRequestId: Schema.Number,
  theme: SurfaceTheme,
  motion: MotionPreference,
  audioEnabled: Schema.Boolean,
  maybeFocusedCampaignIndex: Schema.Option(Schema.Number),
  shortcutsOpen: Schema.Boolean,
  proofDrawerOpen: Schema.Boolean,
  proofStep: ProofStepId,
  copyFeedback: Schema.Option(CopyFeedback),
  evidenceNoteDrafts: Schema.Array(EvidenceNoteDraft),
  displayClockOffsetSec: Schema.Number,
  maybeHighlightedMilestoneId: Schema.Option(Schema.Number),
})
/** Single mutable state owner for the Milestone web application. */
export type Model = typeof Model.Type
