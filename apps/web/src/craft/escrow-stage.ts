import {
  Effect,
  Array as EffectArray,
  Function as EffectFunction,
  Match,
  Option,
  Schema,
  Stream,
} from 'effect'
import { Mount } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import {
  Application,
  BlurFilter,
  Container,
  Graphics,
  RendererType,
  Text,
} from 'pixi.js'

import {
  effectiveCampaignStatus,
  formatEthCompact,
  fundingPercent,
  quorumPercent,
  sameAddress,
} from '../domain'
import { Message } from '../message'
import {
  type CampaignDetail,
  CampaignStatus,
  MilestoneStatus,
  type Model,
  SurfaceTheme,
  TransactionIntent,
  TransactionState,
} from '../model'
import { MountDotGrid, isReducedMotionEffective } from './tactile'

// SNAPSHOT SCHEMA & PURE HELPERS

/** Visual execution state shared across the Pixi stage, snapshot, and SVG fallback. */
export const StageVisualStateSchema = Schema.Literals([
  'idle',
  'running',
  'completed',
  'failed',
  'interrupted',
])
/** Visual execution state of a campaign node or stage rollup. */
export type StageVisualState = typeof StageVisualStateSchema.Type

/** JSON-serializable milestone summary rendered on the Escrow Stage. */
export const EscrowStageMilestoneNode = Schema.Struct({
  id: Schema.Number,
  label: Schema.String,
  amountEth: Schema.String,
  statusTag: Schema.Literals([
    'Pending',
    'ChallengeWindow',
    'Vetoed',
    'Released',
  ]),
  quorumPercent: Schema.Number,
  objectionWeightEth: Schema.String,
  quorumEth: Schema.String,
  donorObjected: Schema.Boolean,
  visualState: StageVisualStateSchema,
})
/** Serialized milestone node inside an Escrow Stage snapshot. */
export type EscrowStageMilestoneNode = typeof EscrowStageMilestoneNode.Type

/** JSON-serializable active transaction summary for the Escrow Stage. */
export const EscrowStageTransaction = Schema.Struct({
  tag: Schema.Literals([
    'Idle',
    'Signing',
    'Pending',
    'ReceiptUnknown',
    'Confirmed',
    'Reverted',
    'WalletRejected',
    'Failed',
  ]),
  label: Schema.String,
  intentTag: Schema.NullOr(Schema.String),
  targetMilestoneId: Schema.NullOr(Schema.Number),
  visualState: StageVisualStateSchema,
})
/** Serialized transaction summary inside an Escrow Stage snapshot. */
export type EscrowStageTransaction = typeof EscrowStageTransaction.Type

/** JSON-serializable Escrow Stage state serialized into `data-escrow-snapshot`. */
export const EscrowStageSnapshot = Schema.Struct({
  campaignAddress: Schema.String,
  campaignTitle: Schema.String,
  campaignStatus: Schema.Literals([
    'Funding',
    'Failed',
    'Active',
    'Canceled',
    'Completed',
  ]),
  poolAmountEth: Schema.String,
  goalAmountEth: Schema.String,
  fundingPercent: Schema.Number,
  lockedDepositEth: Schema.String,
  creatorCreditEth: Schema.String,
  donorContributionEth: Schema.String,
  theme: SurfaceTheme,
  visualState: StageVisualStateSchema,
  hasActiveMotion: Schema.Boolean,
  transaction: EscrowStageTransaction,
  milestones: Schema.Array(EscrowStageMilestoneNode),
})
/** Serialized Escrow Stage snapshot bridging Foldkit Model updates to PixiJS. */
export type EscrowStageSnapshot = typeof EscrowStageSnapshot.Type

const decodeEscrowStageSnapshot =
  Schema.decodeUnknownOption(EscrowStageSnapshot)

/**
 * Estimates monospace text width without triggering DOM layout reflow.
 * @param text String to measure.
 * @param fontSize Font size in pixels.
 */
export const estimateTextWidth = (text: string, fontSize: number): number =>
  text.length * fontSize * 0.56

/**
 * Reduces child visual states using priority `failed > interrupted > running > completed > idle`.
 * @param states Child visual states to roll up.
 */
export const rollupStageState = (
  states: ReadonlyArray<StageVisualState>,
): StageVisualState => {
  if (states.includes('failed')) {
    return 'failed'
  }
  if (states.includes('interrupted')) {
    return 'interrupted'
  }
  if (states.includes('running')) {
    return 'running'
  }
  if (states.includes('completed')) {
    return 'completed'
  }
  return 'idle'
}

const transactionIntentShortLabel = (intent: TransactionIntent): string =>
  TransactionIntent.match(intent, {
    CreateCampaign: () => 'Create',
    Contribute: () => 'Contribute',
    Deliver: ({ milestoneId }) => `Deliver M${milestoneId + 1}`,
    Object: ({ milestoneId }) => `Object M${milestoneId + 1}`,
    Release: ({ milestoneId }) => `Release M${milestoneId + 1}`,
    Finalize: () => 'Finalize',
    ClaimRefund: () => 'Refund',
    Withdraw: () => 'Withdraw',
  })

const transactionTargetMilestoneId = (
  intent: TransactionIntent,
  campaignAddress: CampaignDetail['summary']['address'],
): number | null =>
  TransactionIntent.match<number | null>(intent, {
    CreateCampaign: () => null,
    Contribute: () => null,
    Deliver: ({ campaign, milestoneId }) =>
      sameAddress(campaign, campaignAddress) ? milestoneId : null,
    Object: ({ campaign, milestoneId }) =>
      sameAddress(campaign, campaignAddress) ? milestoneId : null,
    Release: ({ campaign, milestoneId }) =>
      sameAddress(campaign, campaignAddress) ? milestoneId : null,
    Finalize: () => null,
    ClaimRefund: () => null,
    Withdraw: () => null,
  })

const buildTxSnapshot = (
  detail: CampaignDetail,
  transaction: TransactionState,
): EscrowStageTransaction =>
  TransactionState.match<EscrowStageTransaction>(transaction, {
    Idle: () => ({
      tag: 'Idle',
      label: 'Idle',
      intentTag: null,
      targetMilestoneId: null,
      visualState: 'idle',
    }),
    Signing: ({ intent }) => ({
      tag: 'Signing',
      label: `Signing · ${transactionIntentShortLabel(intent)}`,
      intentTag: intent._tag,
      targetMilestoneId: transactionTargetMilestoneId(
        intent,
        detail.summary.address,
      ),
      visualState: 'running',
    }),
    Pending: ({ intent }) => ({
      tag: 'Pending',
      label: `Pending · ${transactionIntentShortLabel(intent)}`,
      intentTag: intent._tag,
      targetMilestoneId: transactionTargetMilestoneId(
        intent,
        detail.summary.address,
      ),
      visualState: 'running',
    }),
    ReceiptUnknown: ({ intent }) => ({
      tag: 'ReceiptUnknown',
      label: `Receipt unknown · ${transactionIntentShortLabel(intent)}`,
      intentTag: intent._tag,
      targetMilestoneId: transactionTargetMilestoneId(
        intent,
        detail.summary.address,
      ),
      visualState: 'interrupted',
    }),
    Confirmed: ({ intent }) => ({
      tag: 'Confirmed',
      label: `Confirmed · ${transactionIntentShortLabel(intent)}`,
      intentTag: intent._tag,
      targetMilestoneId: transactionTargetMilestoneId(
        intent,
        detail.summary.address,
      ),
      visualState: 'completed',
    }),
    Reverted: ({ intent }) => ({
      tag: 'Reverted',
      label: `Reverted · ${transactionIntentShortLabel(intent)}`,
      intentTag: intent._tag,
      targetMilestoneId: transactionTargetMilestoneId(
        intent,
        detail.summary.address,
      ),
      visualState: 'failed',
    }),
    WalletRejected: ({ intent }) => ({
      tag: 'WalletRejected',
      label: `Rejected · ${transactionIntentShortLabel(intent)}`,
      intentTag: intent._tag,
      targetMilestoneId: transactionTargetMilestoneId(
        intent,
        detail.summary.address,
      ),
      visualState: 'interrupted',
    }),
    Failed: ({ intent }) => ({
      tag: 'Failed',
      label: `Failed · ${transactionIntentShortLabel(intent)}`,
      intentTag: intent._tag,
      targetMilestoneId: transactionTargetMilestoneId(
        intent,
        detail.summary.address,
      ),
      visualState: 'failed',
    }),
  })

const milestoneVisualStateFor = (
  effectiveStatus: CampaignStatus,
  milestoneStatus: MilestoneStatus,
  milestoneId: number,
  txSnapshot: EscrowStageTransaction,
): StageVisualState => {
  const isTargetRunning =
    txSnapshot.visualState === 'running' &&
    txSnapshot.targetMilestoneId === milestoneId
  return MilestoneStatus.match<StageVisualState>(milestoneStatus, {
    Pending: () => (isTargetRunning ? 'running' : 'idle'),
    ChallengeWindow: () => {
      if (effectiveStatus._tag === 'Failed') {
        return 'failed'
      }
      if (effectiveStatus._tag === 'Canceled') {
        return 'interrupted'
      }
      return 'running'
    },
    Vetoed: () => 'failed',
    Released: () => 'completed',
  })
}

const campaignBaseVisualState = (status: CampaignStatus): StageVisualState =>
  CampaignStatus.match<StageVisualState>(status, {
    Funding: () => 'idle',
    Failed: () => 'failed',
    Active: () => 'idle',
    Canceled: () => 'interrupted',
    Completed: () => 'completed',
  })

/**
 * Builds a JSON-serializable Escrow Stage snapshot from campaign detail, transaction state, and theme.
 * @param detail Loaded campaign detail at the latest chain block.
 * @param transaction Active wallet/chain transaction state.
 * @param theme Active surface theme (`dark` or `paper`).
 */
export const buildEscrowStageSnapshot = (
  detail: CampaignDetail,
  transaction: TransactionState,
  theme: SurfaceTheme,
): EscrowStageSnapshot => {
  const effectiveStatus = effectiveCampaignStatus(detail)
  const txSnapshot = buildTxSnapshot(detail, transaction)
  const milestones: Array<EscrowStageMilestoneNode> = EffectArray.map(
    detail.milestones,
    milestone => ({
      id: milestone.id,
      label: `M${String(milestone.id + 1).padStart(2, '0')} · ${formatEthCompact(milestone.amount)} ETH`,
      amountEth: formatEthCompact(milestone.amount),
      statusTag: milestone.status._tag,
      quorumPercent: quorumPercent(milestone.objectionWeight, milestone.quorum),
      objectionWeightEth: formatEthCompact(milestone.objectionWeight),
      quorumEth: formatEthCompact(milestone.quorum),
      donorObjected: milestone.donorObjected,
      visualState: milestoneVisualStateFor(
        effectiveStatus,
        milestone.status,
        milestone.id,
        txSnapshot,
      ),
    }),
  )

  const rolled = rollupStageState([
    campaignBaseVisualState(effectiveStatus),
    txSnapshot.visualState,
    ...EffectArray.map(milestones, node => node.visualState),
  ])

  const allMilestonesCompleted =
    EffectArray.isReadonlyArrayNonEmpty(milestones) &&
    milestones.every(node => node.visualState === 'completed')

  const visualState: StageVisualState =
    rolled === 'completed' &&
    effectiveStatus._tag !== 'Completed' &&
    txSnapshot.tag !== 'Confirmed' &&
    !allMilestonesCompleted
      ? 'idle'
      : rolled

  const hasActiveMotion =
    txSnapshot.visualState === 'running' ||
    milestones.some(node => node.visualState === 'running')

  return {
    campaignAddress: detail.summary.address,
    campaignTitle: detail.summary.title,
    campaignStatus: effectiveStatus._tag,
    poolAmountEth: formatEthCompact(detail.totalRaised),
    goalAmountEth: formatEthCompact(detail.summary.goal),
    fundingPercent: fundingPercent(detail.totalRaised, detail.summary.goal),
    lockedDepositEth: formatEthCompact(detail.lockedDeposit),
    creatorCreditEth: formatEthCompact(detail.creatorWithdrawableAmount),
    donorContributionEth: formatEthCompact(detail.donorContribution),
    theme,
    visualState,
    hasActiveMotion,
    transaction: txSnapshot,
    milestones,
  }
}

const parseEscrowStageSnapshot = (
  raw: string | null,
): Option.Option<EscrowStageSnapshot> => {
  if (raw === null || raw === '') {
    return Option.none()
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    return decodeEscrowStageSnapshot(parsed)
  } catch {
    return Option.none()
  }
}

/** Anchor descriptor for a `CompletionRingPortal` SVG celebration ring. */
export interface CompletionRingTarget {
  readonly key: string
  readonly milestoneId: number | null
}

/**
 * Detects newly `Released` milestones or newly `Confirmed` transactions between snapshots.
 * @param maybePrevious Prior stage snapshot, if one was already observed.
 * @param next Latest stage snapshot.
 */
export const detectCompletionTransitions = (
  maybePrevious: Option.Option<EscrowStageSnapshot>,
  next: EscrowStageSnapshot,
): ReadonlyArray<CompletionRingTarget> =>
  Option.match(maybePrevious, {
    onNone: () => [],
    onSome: previous => {
      if (previous.campaignAddress !== next.campaignAddress) {
        return []
      }
      const releasedMilestones = EffectArray.getSomes(
        EffectArray.map(next.milestones, node => {
          const prior = EffectArray.findFirst(
            previous.milestones,
            candidate => candidate.id === node.id,
          )
          return Option.match(prior, {
            onNone: () => Option.none<CompletionRingTarget>(),
            onSome: prevNode =>
              prevNode.statusTag !== 'Released' && node.statusTag === 'Released'
                ? Option.some({
                    key: `milestone-${node.id}`,
                    milestoneId: node.id,
                  })
                : Option.none<CompletionRingTarget>(),
          })
        }),
      )
      const txNewlyConfirmed =
        previous.transaction.tag !== 'Confirmed' &&
        next.transaction.tag === 'Confirmed'
      if (!txNewlyConfirmed) {
        return releasedMilestones
      }
      const targetId = next.transaction.targetMilestoneId
      const alreadyCovered =
        targetId !== null &&
        releasedMilestones.some(entry => entry.milestoneId === targetId)
      if (alreadyCovered) {
        return releasedMilestones
      }
      return EffectArray.append(releasedMilestones, {
        key:
          targetId !== null
            ? `tx-milestone-${targetId}`
            : `tx-${next.transaction.intentTag ?? 'confirmed'}`,
        milestoneId: targetId,
      })
    },
  })

// DETERMINISTIC STAGE LAYOUT & THEME PALETTE

interface StageNodeBox {
  readonly key: string
  readonly title: string
  readonly subtitle: string
  readonly visualState: StageVisualState
  readonly milestoneId: number | null
  readonly progressRatio: number | null
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

interface StageLayout {
  readonly width: number
  readonly height: number
  readonly compact: boolean
  readonly pool: StageNodeBox
  readonly milestones: ReadonlyArray<StageNodeBox>
  readonly settlement: StageNodeBox
}

interface StageDisplayMilestone {
  readonly key: string
  readonly milestoneId: number | null
  readonly title: string
  readonly subtitle: string
  readonly visualState: StageVisualState
  readonly progressRatio: number | null
}

const MAX_DISPLAY_MILESTONES = 6

const milestoneStatusSummary = (node: EscrowStageMilestoneNode): string =>
  Match.value(node.statusTag).pipe(
    Match.when('Pending', () => 'Awaiting delivery'),
    Match.when('ChallengeWindow', () => `Window · ${node.quorumPercent}% obj`),
    Match.when('Released', () => 'Released ✓'),
    Match.when('Vetoed', () => `Vetoed · ${node.quorumPercent}%`),
    Match.exhaustive,
  )

const buildDisplayMilestones = (
  milestones: ReadonlyArray<EscrowStageMilestoneNode>,
): ReadonlyArray<StageDisplayMilestone> => {
  if (EffectArray.isReadonlyArrayEmpty(milestones)) {
    return [
      {
        key: 'milestone-empty',
        milestoneId: null,
        title: 'No milestones',
        subtitle: '0 ETH',
        visualState: 'idle',
        progressRatio: null,
      },
    ]
  }
  if (milestones.length <= MAX_DISPLAY_MILESTONES) {
    return EffectArray.map(milestones, node => ({
      key: `milestone-${node.id}`,
      milestoneId: node.id,
      title: node.label,
      subtitle: milestoneStatusSummary(node),
      visualState: node.visualState,
      progressRatio:
        node.statusTag === 'ChallengeWindow' ? node.quorumPercent / 100 : null,
    }))
  }
  const head = milestones.slice(0, MAX_DISPLAY_MILESTONES - 1)
  const tail = milestones.slice(MAX_DISPLAY_MILESTONES - 1)
  const headItems: Array<StageDisplayMilestone> = EffectArray.map(
    head,
    node => ({
      key: `milestone-${node.id}`,
      milestoneId: node.id,
      title: node.label,
      subtitle: milestoneStatusSummary(node),
      visualState: node.visualState,
      progressRatio:
        node.statusTag === 'ChallengeWindow' ? node.quorumPercent / 100 : null,
    }),
  )
  const tailRollup = rollupStageState(
    EffectArray.map(tail, node => node.visualState),
  )
  return EffectArray.append(headItems, {
    key: `milestone-group-${head.length}`,
    milestoneId: null,
    title: `+${tail.length} more milestones`,
    subtitle: `Rollup · ${tailRollup}`,
    visualState: tailRollup,
    progressRatio: null,
  })
}

const isDonorRefundPath = (snapshot: EscrowStageSnapshot): boolean =>
  snapshot.campaignStatus === 'Failed'

const settlementVisualState = (
  snapshot: EscrowStageSnapshot,
): StageVisualState => {
  if (
    snapshot.transaction.visualState === 'running' &&
    (snapshot.transaction.intentTag === 'Withdraw' ||
      snapshot.transaction.intentTag === 'ClaimRefund')
  ) {
    return 'running'
  }
  if (
    snapshot.transaction.tag === 'Confirmed' &&
    (snapshot.transaction.intentTag === 'Withdraw' ||
      snapshot.transaction.intentTag === 'ClaimRefund')
  ) {
    return 'completed'
  }
  if (snapshot.campaignStatus === 'Failed') {
    return 'failed'
  }
  if (snapshot.campaignStatus === 'Canceled') {
    return 'interrupted'
  }
  if (
    snapshot.campaignStatus === 'Completed' ||
    snapshot.creatorCreditEth !== '0'
  ) {
    return 'completed'
  }
  return 'idle'
}

const poolVisualState = (snapshot: EscrowStageSnapshot): StageVisualState => {
  if (
    snapshot.transaction.visualState === 'running' &&
    (snapshot.transaction.intentTag === 'Contribute' ||
      snapshot.transaction.intentTag === 'Finalize')
  ) {
    return 'running'
  }
  if (snapshot.campaignStatus === 'Failed') {
    return 'failed'
  }
  if (snapshot.campaignStatus === 'Canceled') {
    return 'interrupted'
  }
  if (snapshot.campaignStatus === 'Completed') {
    return 'completed'
  }
  if (snapshot.transaction.visualState === 'failed') {
    return 'failed'
  }
  if (snapshot.transaction.visualState === 'interrupted') {
    return 'interrupted'
  }
  return 'idle'
}

/** Computes responsive node coordinates deterministically using `estimateTextWidth`. */
const computeStageLayout = (
  rawWidth: number,
  rawHeight: number,
  snapshot: EscrowStageSnapshot,
): StageLayout => {
  const width = Math.max(320, Math.round(rawWidth))
  const compact = width < 640
  const padX = compact ? 14 : 20
  const padY = 18
  const cardHeight = 54
  const gapY = 12
  const displayMilestones = buildDisplayMilestones(snapshot.milestones)

  const poolTitle = 'CAMPAIGN RAISED'
  const poolSubtitle = `${snapshot.poolAmountEth} / ${snapshot.goalAmountEth} ETH · Dep ${snapshot.lockedDepositEth}`
  const settlementTitle =
    snapshot.campaignStatus === 'Completed'
      ? 'CREATOR PULL'
      : isDonorRefundPath(snapshot)
        ? 'DONOR REFUND'
        : 'CREATOR CREDIT'
  const settlementSubtitle = isDonorRefundPath(snapshot)
    ? `Refundable ${snapshot.donorContributionEth} ETH`
    : `Credit ${snapshot.creatorCreditEth} ETH`

  if (compact) {
    const fullW = width - padX * 2
    const poolY = padY
    const milestoneStartY = poolY + cardHeight + 22
    const milestoneBoxes = EffectArray.map(
      displayMilestones,
      (item, index) => ({
        key: item.key,
        title: item.title,
        subtitle: item.subtitle,
        visualState: item.visualState,
        milestoneId: item.milestoneId,
        progressRatio: item.progressRatio,
        x: padX,
        y: milestoneStartY + index * (cardHeight + gapY),
        width: fullW,
        height: cardHeight,
      }),
    )
    const lastMilestoneBottom =
      milestoneStartY +
      displayMilestones.length * cardHeight +
      Math.max(0, displayMilestones.length - 1) * gapY
    const settlementY = lastMilestoneBottom + 22
    const totalHeight = Math.max(rawHeight, settlementY + cardHeight + padY)
    return {
      width,
      height: totalHeight,
      compact: true,
      pool: {
        key: 'pool',
        title: poolTitle,
        subtitle: poolSubtitle,
        visualState: poolVisualState(snapshot),
        milestoneId: null,
        progressRatio: snapshot.fundingPercent / 100,
        x: padX,
        y: poolY,
        width: fullW,
        height: cardHeight,
      },
      milestones: milestoneBoxes,
      settlement: {
        key: 'settlement',
        title: settlementTitle,
        subtitle: settlementSubtitle,
        visualState: settlementVisualState(snapshot),
        milestoneId: null,
        progressRatio: null,
        x: padX,
        y: settlementY,
        width: fullW,
        height: cardHeight,
      },
    }
  }

  const poolWidth = Math.max(
    164,
    Math.min(
      230,
      Math.round(
        Math.max(
          estimateTextWidth(poolTitle, 11),
          estimateTextWidth(poolSubtitle, 11),
        ) + 28,
      ),
    ),
  )
  const settlementWidth = Math.max(
    156,
    Math.min(
      220,
      Math.round(
        Math.max(
          estimateTextWidth(settlementTitle, 11),
          estimateTextWidth(settlementSubtitle, 11),
        ) + 28,
      ),
    ),
  )
  const middleAvailable = Math.max(
    160,
    width - padX * 2 - poolWidth - settlementWidth - 72,
  )
  const stackHeight =
    displayMilestones.length * cardHeight +
    Math.max(0, displayMilestones.length - 1) * gapY
  const height = Math.max(rawHeight, stackHeight + padY * 2 + 12, 220)
  const centerY = height / 2
  const middleStartY = (height - stackHeight) / 2
  const middleCenterX = padX + poolWidth + 36 + middleAvailable / 2

  const uniformMilestoneW = displayMilestones.reduce((maxW, item) => {
    const textW = Math.max(
      estimateTextWidth(item.title, 12),
      estimateTextWidth(item.subtitle, 10),
    )
    const completedBonus = item.visualState === 'completed' ? 16 : 0
    const boxW = Math.max(
      148,
      Math.min(middleAvailable, Math.round(textW + 30 + completedBonus)),
    )
    return Math.max(maxW, boxW)
  }, 148)
  const milestoneX = Math.round(middleCenterX - uniformMilestoneW / 2)

  const milestoneBoxes = EffectArray.map(displayMilestones, (item, index) => ({
    key: item.key,
    title: item.title,
    subtitle: item.subtitle,
    visualState: item.visualState,
    milestoneId: item.milestoneId,
    progressRatio: item.progressRatio,
    x: milestoneX,
    y: Math.round(middleStartY + index * (cardHeight + gapY)),
    width: uniformMilestoneW,
    height: cardHeight,
  }))

  return {
    width,
    height,
    compact: false,
    pool: {
      key: 'pool',
      title: poolTitle,
      subtitle: poolSubtitle,
      visualState: poolVisualState(snapshot),
      milestoneId: null,
      progressRatio: snapshot.fundingPercent / 100,
      x: padX,
      y: Math.round(centerY - cardHeight / 2),
      width: poolWidth,
      height: cardHeight,
    },
    milestones: milestoneBoxes,
    settlement: {
      key: 'settlement',
      title: settlementTitle,
      subtitle: settlementSubtitle,
      visualState: settlementVisualState(snapshot),
      milestoneId: null,
      progressRatio: null,
      x: width - padX - settlementWidth,
      y: Math.round(centerY - cardHeight / 2),
      width: settlementWidth,
      height: cardHeight,
    },
  }
}

// THEME & STATE COLOR PALETTE

interface ThemePalette {
  readonly cardBg: number
  readonly cardBgRunning: number
  readonly cardBgCompleted: number
  readonly cardBgFailed: number
  readonly cardBgInterrupted: number
  readonly textPrimary: string
  readonly textMuted: string
  readonly connector: number
  readonly trackBg: number
}

const DARK_PALETTE: ThemePalette = {
  cardBg: 0x0b0b0c,
  cardBgRunning: 0x0f1b2e,
  cardBgCompleted: 0x0c1d12,
  cardBgFailed: 0x221414,
  cardBgInterrupted: 0x24170c,
  textPrimary: '#f1efe8',
  textMuted: '#9ca3af',
  connector: 0x334155,
  trackBg: 0x1f2937,
}

const PAPER_PALETTE: ThemePalette = {
  cardBg: 0xfbf7ec,
  cardBgRunning: 0xeef4ff,
  cardBgCompleted: 0xebf5ee,
  cardBgFailed: 0xfbeceb,
  cardBgInterrupted: 0xfdf2e9,
  textPrimary: '#1b1d18',
  textMuted: '#5f6358',
  connector: 0xbab4a4,
  trackBg: 0xd6d0c0,
}

const paletteForTheme = (theme: SurfaceTheme): ThemePalette =>
  theme === 'paper' ? PAPER_PALETTE : DARK_PALETTE

interface StateColors {
  readonly border: number
  readonly accent: number
  readonly hex: string
}

const stateColors = (state: StageVisualState): StateColors =>
  Match.value(state).pipe(
    Match.when('idle', () => ({
      border: 0x475569,
      accent: 0x64748b,
      hex: '#475569',
    })),
    Match.when('running', () => ({
      border: 0x64c8ff,
      accent: 0x3b82f6,
      hex: '#3b82f6',
    })),
    Match.when('completed', () => ({
      border: 0x15803d,
      accent: 0x34d399,
      hex: '#15803d',
    })),
    Match.when('failed', () => ({
      border: 0xef4444,
      accent: 0xff2d2d,
      hex: '#ef4444',
    })),
    Match.when('interrupted', () => ({
      border: 0xf97316,
      accent: 0xfb923c,
      hex: '#f97316',
    })),
    Match.exhaustive,
  )

const cardFillForState = (
  state: StageVisualState,
  palette: ThemePalette,
): number =>
  Match.value(state).pipe(
    Match.when('idle', () => palette.cardBg),
    Match.when('running', () => palette.cardBgRunning),
    Match.when('completed', () => palette.cardBgCompleted),
    Match.when('failed', () => palette.cardBgFailed),
    Match.when('interrupted', () => palette.cardBgInterrupted),
    Match.exhaustive,
  )

// PIXI SAFETY HELPERS

const GLITCH_GLYPHS = ['#', '%', '@', '&', '*', '+', '!', '?', '≠', '≡']

const resolveDevicePixelRatio = (): number =>
  typeof window !== 'undefined' && Number.isFinite(window.devicePixelRatio)
    ? Math.min(2, Math.max(1, window.devicePixelRatio))
    : 1

const prefersReducedMotion = (): boolean => isReducedMotionEffective()

const isRendererReady = (app: Application): boolean => {
  if (app.renderer == null || app.stage == null || app.stage.destroyed) {
    return false
  }
  const maybeDestroyed = Reflect.get(app.renderer, 'destroyed')
  return maybeDestroyed !== true && app.renderer.renderPipes != null
}

const tryDestroyApplication = (
  app: Application,
  initialized: boolean,
): void => {
  if (!initialized) {
    return
  }
  try {
    if (isRendererReady(app)) {
      app.destroy(
        { removeView: true },
        { children: true, context: true, style: true },
      )
    }
  } catch {
    // Destruction is best effort because Pixi can throw after context loss.
  }
}

const safeRenderStage = (app: Application): boolean => {
  if (!isRendererReady(app)) {
    return false
  }
  try {
    app.renderer.render({ container: app.stage })
    return true
  } catch {
    return false
  }
}

const disposeBlurFilterBestEffort = (
  container: Container,
  filter: BlurFilter,
): void => {
  container.filters = null
  try {
    filter.blurXFilter.destroy()
    filter.blurYFilter.destroy()
    filter.destroy()
  } catch {
    // Filter destruction is best effort because the GPU context can already be gone.
  }
}

const tryAppInit = async (
  app: Application,
  resolution: number,
): Promise<boolean> => {
  try {
    await app.init({
      backgroundAlpha: 0,
      antialias: true,
      resolution,
      autoDensity: true,
      preference: 'webgl',
      width: 1,
      height: 1,
    })
    return true
  } catch {
    return false
  }
}

const tryAnimateCircle = (
  circle: SVGCircleElement,
  keyframes: Array<Record<string, string | number>>,
  duration: number,
  easing: string,
): void => {
  try {
    if (typeof circle.animate === 'function') {
      circle.animate(keyframes, { duration, easing, fill: 'forwards' })
    }
  } catch {
    // WAAPI can be absent or blocked in embedded browsers.
  }
}

// PIXI SCENE NODE RUNTIME

interface NodeVisualEntry {
  readonly key: string
  readonly container: Container
  readonly glowContainer: Container
  readonly glowGraphics: Graphics
  readonly cardGraphics: Graphics
  readonly sweepFallbackGraphics: Graphics
  readonly shockwaveGraphics: Graphics
  readonly titleText: Text
  readonly metricText: Text
  readonly badgeText: Text
  blurFilter: BlurFilter | null
  cachedWidth: number
  cachedHeight: number
  cachedState: StageVisualState
  cachedTheme: SurfaceTheme
  cachedTitle: string
  cachedMetric: string
  cachedProgress: number | null
  stateEnteredAt: number
  exiting: boolean
  exitStartedAt: number
  targetX: number
  targetY: number
}

const createNodeEntry = (
  box: StageNodeBox,
  theme: SurfaceTheme,
  now: number,
): NodeVisualEntry => {
  const palette = paletteForTheme(theme)
  const container = new Container()
  container.alpha = 0
  container.position.set(box.x + box.width / 2, box.y + box.height / 2)
  container.pivot.set(box.width / 2, box.height / 2)

  const glowContainer = new Container()
  const glowGraphics = new Graphics()
  glowContainer.addChild(glowGraphics)

  const cardGraphics = new Graphics()
  const sweepFallbackGraphics = new Graphics()
  const shockwaveGraphics = new Graphics()

  const titleText = new Text({
    text: box.title,
    style: {
      fontFamily: "'JetBrains Mono', 'IBM Plex Mono', monospace",
      fontSize: 11,
      fontWeight: '600',
      fill: palette.textPrimary,
    },
  })
  titleText.position.set(12, 9)

  const metricText = new Text({
    text: box.subtitle,
    style: {
      fontFamily: "'JetBrains Mono', 'IBM Plex Mono', monospace",
      fontSize: 10,
      fontWeight: '400',
      fill: palette.textMuted,
    },
  })
  metricText.position.set(12, 26)

  const badgeText = new Text({
    text: '',
    style: {
      fontFamily: "'JetBrains Mono', 'IBM Plex Mono', monospace",
      fontSize: 10,
      fontWeight: '700',
      fill: '#ef4444',
    },
  })
  badgeText.visible = false

  container.addChild(
    glowContainer,
    cardGraphics,
    sweepFallbackGraphics,
    shockwaveGraphics,
    titleText,
    metricText,
    badgeText,
  )

  return {
    key: box.key,
    container,
    glowContainer,
    glowGraphics,
    cardGraphics,
    sweepFallbackGraphics,
    shockwaveGraphics,
    titleText,
    metricText,
    badgeText,
    blurFilter: null,
    cachedWidth: 0,
    cachedHeight: 0,
    cachedState: box.visualState,
    cachedTheme: theme,
    cachedTitle: box.title,
    cachedMetric: box.subtitle,
    cachedProgress: box.progressRatio,
    stateEnteredAt: now,
    exiting: false,
    exitStartedAt: 0,
    targetX: box.x,
    targetY: box.y,
  }
}

const disposeNodeEntry = (entry: NodeVisualEntry): void => {
  if (entry.blurFilter !== null) {
    disposeBlurFilterBestEffort(entry.glowContainer, entry.blurFilter)
    entry.blurFilter = null
  }
  if (entry.container.parent !== null) {
    entry.container.parent.removeChild(entry.container)
  }
  if (!entry.container.destroyed) {
    entry.container.destroy({ children: true, context: true, style: true })
  }
}

const ensureNodeBlurFilter = (entry: NodeVisualEntry): BlurFilter => {
  if (entry.blurFilter !== null) {
    return entry.blurFilter
  }
  const blurFilter = new BlurFilter({ strength: 8, quality: 2 })
  entry.glowContainer.filters = [blurFilter]
  entry.blurFilter = blurFilter
  return blurFilter
}

const clearNodeBlurFilter = (entry: NodeVisualEntry): void => {
  if (entry.blurFilter !== null) {
    disposeBlurFilterBestEffort(entry.glowContainer, entry.blurFilter)
    entry.blurFilter = null
  }
}

const rebuildNodeGeometry = (
  entry: NodeVisualEntry,
  box: StageNodeBox,
  theme: SurfaceTheme,
): void => {
  const palette = paletteForTheme(theme)
  const colors = stateColors(box.visualState)
  const fill = cardFillForState(box.visualState, palette)

  entry.cardGraphics.clear()
  entry.cardGraphics
    .rect(0, 0, box.width, box.height)
    .fill({ color: fill, alpha: 0.96 })
    .stroke({
      width: box.visualState === 'idle' ? 1 : 1.5,
      color: colors.border,
    })

  entry.cardGraphics.rect(0, 0, 3, box.height).fill({ color: colors.accent })

  if (box.progressRatio !== null) {
    const barW = Math.max(0, box.width - 24)
    const clampedRatio = Math.min(1, Math.max(0, box.progressRatio))
    entry.cardGraphics
      .rect(12, box.height - 9, barW, 3)
      .fill({ color: palette.trackBg })
    if (clampedRatio > 0) {
      entry.cardGraphics
        .rect(12, box.height - 9, Math.max(3, barW * clampedRatio), 3)
        .fill({ color: colors.accent })
    }
  }

  entry.glowGraphics.clear()
  if (box.visualState === 'completed') {
    entry.glowGraphics
      .rect(-2, -2, box.width + 4, box.height + 4)
      .stroke({ width: 3, color: colors.accent, alpha: 0.7 })
  }

  entry.titleText.text = box.title
  entry.titleText.style.fill = palette.textPrimary
  entry.metricText.text = box.subtitle
  entry.metricText.style.fill = palette.textMuted

  entry.container.pivot.set(box.width / 2, box.height / 2)
  entry.targetX = box.x
  entry.targetY = box.y

  entry.cachedWidth = box.width
  entry.cachedHeight = box.height
  entry.cachedState = box.visualState
  entry.cachedTheme = theme
  entry.cachedTitle = box.title
  entry.cachedMetric = box.subtitle
  entry.cachedProgress = box.progressRatio
}

const renderGraphicsSweepFallback = (
  entry: NodeVisualEntry,
  elapsedSec: number,
  color: number,
): void => {
  const w = entry.cachedWidth
  const h = entry.cachedHeight
  if (w <= 0 || h <= 0) {
    return
  }
  const travel = ((elapsedSec * 0.65) % 1.4) - 0.2
  const sweepX = travel * w
  const bandW = Math.max(22, w * 0.22)
  const left = Math.max(0, sweepX - bandW / 2)
  const right = Math.min(w, sweepX + bandW / 2)
  entry.sweepFallbackGraphics.clear()
  if (right > left) {
    entry.sweepFallbackGraphics
      .rect(left, 1, right - left, Math.max(1, h - 2))
      .fill({ color, alpha: 0.14 })
    entry.sweepFallbackGraphics
      .moveTo(sweepX, 2)
      .lineTo(sweepX, h - 2)
      .stroke({ width: 1.5, color, alpha: 0.65 })
    entry.sweepFallbackGraphics
      .circle(sweepX, h / 2, 2.2)
      .fill({ color, alpha: 0.9 })
    const echoLeft = Math.max(0, left - bandW * 0.8)
    const echoRight = Math.min(w, right - bandW * 0.8)
    if (echoRight > echoLeft) {
      entry.sweepFallbackGraphics
        .rect(echoLeft, 1, echoRight - echoLeft, Math.max(1, h - 2))
        .fill({ color, alpha: 0.07 })
    }
  }
}

const ensureEdgesGraphics = (edgesLayer: Container): Graphics => {
  const existing = edgesLayer.children[0]
  if (existing instanceof Graphics) {
    return existing
  }
  const graphics = new Graphics()
  edgesLayer.addChild(graphics)
  return graphics
}

const drawConnectors = (
  edgesLayer: Container,
  layout: StageLayout,
  snapshot: EscrowStageSnapshot,
): void => {
  const graphics = ensureEdgesGraphics(edgesLayer)

  graphics.clear()
  const palette = paletteForTheme(snapshot.theme)
  const pool = layout.pool
  const settlement = layout.settlement

  layout.milestones.forEach(mBox => {
    const edgeColors = stateColors(mBox.visualState)
    const edgeColor =
      mBox.visualState === 'idle' ? palette.connector : edgeColors.border
    const alpha = mBox.visualState === 'idle' ? 0.65 : 0.9

    if (layout.compact) {
      const startX = pool.x + pool.width / 2
      const startY = pool.y + pool.height
      const endX = mBox.x + mBox.width / 2
      const endY = mBox.y
      graphics
        .moveTo(startX, startY)
        .lineTo(endX, endY)
        .stroke({ width: 1.5, color: edgeColor, alpha })

      const settleStartY = mBox.y + mBox.height
      const settleEndX = settlement.x + settlement.width / 2
      const settleEndY = settlement.y
      graphics
        .moveTo(endX, settleStartY)
        .lineTo(settleEndX, settleEndY)
        .stroke({ width: 1.5, color: edgeColor, alpha })
      return
    }

    const poolOutX = pool.x + pool.width
    const poolOutY = pool.y + pool.height / 2
    const mInX = mBox.x
    const mMidY = mBox.y + mBox.height / 2
    const mOutX = mBox.x + mBox.width
    const settleInX = settlement.x
    const settleInY = settlement.y + settlement.height / 2
    const midLeftX = (poolOutX + mInX) / 2
    const midRightX = (mOutX + settleInX) / 2

    graphics
      .moveTo(poolOutX, poolOutY)
      .bezierCurveTo(midLeftX, poolOutY, midLeftX, mMidY, mInX, mMidY)
      .stroke({ width: 1.5, color: edgeColor, alpha })

    graphics
      .moveTo(mOutX, mMidY)
      .bezierCurveTo(
        midRightX,
        mMidY,
        midRightX,
        settleInY,
        settleInX,
        settleInY,
      )
      .stroke({ width: 1.5, color: edgeColor, alpha })
  })
}

interface StageFlowPoint {
  readonly x: number
  readonly y: number
}

const interpolatePoint = (
  start: StageFlowPoint,
  end: StageFlowPoint,
  progress: number,
): StageFlowPoint => ({
  x: start.x + (end.x - start.x) * progress,
  y: start.y + (end.y - start.y) * progress,
})

const interpolateBezier = (
  start: StageFlowPoint,
  control1: StageFlowPoint,
  control2: StageFlowPoint,
  end: StageFlowPoint,
  progress: number,
): StageFlowPoint => {
  const inverse = 1 - progress
  return {
    x:
      inverse ** 3 * start.x +
      3 * inverse ** 2 * progress * control1.x +
      3 * inverse * progress ** 2 * control2.x +
      progress ** 3 * end.x,
    y:
      inverse ** 3 * start.y +
      3 * inverse ** 2 * progress * control1.y +
      3 * inverse * progress ** 2 * control2.y +
      progress ** 3 * end.y,
  }
}

const stageFlowPoint = (
  layout: StageLayout,
  milestone: StageNodeBox,
  progress: number,
): StageFlowPoint => {
  const pool = layout.pool
  const settlement = layout.settlement
  if (layout.compact) {
    const start =
      progress < 0.5
        ? { x: pool.x + pool.width / 2, y: pool.y + pool.height }
        : {
            x: milestone.x + milestone.width / 2,
            y: milestone.y + milestone.height,
          }
    const end =
      progress < 0.5
        ? { x: milestone.x + milestone.width / 2, y: milestone.y }
        : { x: settlement.x + settlement.width / 2, y: settlement.y }
    return interpolatePoint(
      start,
      end,
      progress < 0.5 ? progress * 2 : (progress - 0.5) * 2,
    )
  }

  const poolOut = { x: pool.x + pool.width, y: pool.y + pool.height / 2 }
  const milestoneIn = { x: milestone.x, y: milestone.y + milestone.height / 2 }
  const milestoneOut = {
    x: milestone.x + milestone.width,
    y: milestone.y + milestone.height / 2,
  }
  const settlementIn = {
    x: settlement.x,
    y: settlement.y + settlement.height / 2,
  }
  if (progress < 0.5) {
    const midX = (poolOut.x + milestoneIn.x) / 2
    return interpolateBezier(
      poolOut,
      { x: midX, y: poolOut.y },
      { x: midX, y: milestoneIn.y },
      milestoneIn,
      progress * 2,
    )
  }
  const midX = (milestoneOut.x + settlementIn.x) / 2
  return interpolateBezier(
    milestoneOut,
    { x: midX, y: milestoneOut.y },
    { x: midX, y: settlementIn.y },
    settlementIn,
    (progress - 0.5) * 2,
  )
}

const AMBIENT_TRAVERSAL_MS = 5_200
const AMBIENT_HEARTBEAT_PERIOD_MS = 4_000
const AMBIENT_HEARTBEAT_MIN_ALPHA = 0.12
const AMBIENT_HEARTBEAT_MAX_ALPHA = 0.34
const AMBIENT_FRAME_INTERVAL_MS = 40
const RECEIPT_BURST_MS = 950

interface ReceiptPacketBurst {
  readonly startedAt: number
  readonly targetMilestoneId: number | null
  readonly direction: 'to-milestone' | 'to-settlement' | 'all'
}

/**
 * Computes the soft endpoint fade envelope (`0` at segment endpoints, `1` at midpoint)
 * for an ambient edge pulse traveling `Pool -> Milestone -> Settlement`.
 * @param progress Normalized traversal progress in `[0, 1)`.
 */
export const ambientEndpointFade = (progress: number): number => {
  const wrapped = ((progress % 1) + 1) % 1
  const segmentProgress = wrapped < 0.5 ? wrapped * 2 : (wrapped - 0.5) * 2
  return Math.sin(Math.PI * segmentProgress)
}

/**
 * Computes the calm breathing border/halo alpha (`0.12..0.34`) on a 4s sine cycle.
 * @param now Timestamp in milliseconds.
 */
export const ambientHeartbeatAlpha = (now: number): number => {
  const phase = (now / AMBIENT_HEARTBEAT_PERIOD_MS) * Math.PI * 2
  const normalized = 0.5 + 0.5 * Math.sin(phase)
  return (
    AMBIENT_HEARTBEAT_MIN_ALPHA +
    normalized * (AMBIENT_HEARTBEAT_MAX_ALPHA - AMBIENT_HEARTBEAT_MIN_ALPHA)
  )
}

/**
 * Resolves the layout node key that should display the subtle ambient heartbeat halo:
 * `pool` during Funding, next `ChallengeWindow`/`Pending` milestone during Active,
 * or `settlement` when Completed/Failed/Canceled.
 */
export const resolveAmbientFocusKey = (
  snapshot: EscrowStageSnapshot,
  layout: { readonly milestones: ReadonlyArray<{ readonly key: string }> },
): Option.Option<string> => {
  if (snapshot.campaignStatus === 'Funding') {
    return Option.some('pool')
  }
  if (
    snapshot.campaignStatus === 'Completed' ||
    snapshot.campaignStatus === 'Failed' ||
    snapshot.campaignStatus === 'Canceled'
  ) {
    return Option.some('settlement')
  }
  const nextActionable =
    snapshot.milestones.find(node => node.statusTag === 'ChallengeWindow') ??
    snapshot.milestones.find(node => node.statusTag === 'Pending')
  if (nextActionable === undefined) {
    return Option.some('settlement')
  }
  const directKey = `milestone-${nextActionable.id}`
  const hasDirectBox = layout.milestones.some(box => box.key === directKey)
  if (hasDirectBox) {
    return Option.some(directKey)
  }
  const fallbackBox = layout.milestones[layout.milestones.length - 1]
  return fallbackBox !== undefined
    ? Option.some(fallbackBox.key)
    : Option.some('settlement')
}

const ambientAccentColor = (
  snapshot: EscrowStageSnapshot,
  theme: SurfaceTheme,
): number => {
  if (
    snapshot.campaignStatus === 'Failed' ||
    snapshot.campaignStatus === 'Canceled'
  ) {
    return theme === 'paper' ? 0x9e3427 : 0xf87171
  }
  if (snapshot.campaignStatus === 'Completed') {
    return theme === 'paper' ? 0x526649 : 0x34d399
  }
  return theme === 'paper' ? 0xef5b2a : 0x34d399
}

const renderStageFlowParticles = (
  graphics: Graphics,
  layout: StageLayout,
  snapshot: EscrowStageSnapshot,
  now: number,
  focusKey: Option.Option<string>,
  receiptBurst: ReceiptPacketBurst | null,
): void => {
  graphics.clear()
  const ambientColor = ambientAccentColor(snapshot, snapshot.theme)
  const isPaper = snapshot.theme === 'paper'
  const focusedMilestoneKey = Option.match(focusKey, {
    onNone: () => null,
    onSome: key => (key.startsWith('milestone-') ? key : null),
  })
  const burstActive =
    receiptBurst !== null && now - receiptBurst.startedAt < RECEIPT_BURST_MS
  const burstProgress = burstActive
    ? Math.min(
        1,
        Math.max(0, (now - receiptBurst.startedAt) / RECEIPT_BURST_MS),
      )
    : 0

  layout.milestones.forEach((milestone, milestoneIndex) => {
    const active = milestone.visualState === 'running'
    if (active) {
      const color = stateColors(milestone.visualState).accent
      EffectArray.forEach(
        EffectArray.makeBy(5, index => index),
        particleIndex => {
          const progress =
            (now / 1_800 + milestoneIndex * 0.17 + particleIndex / 5) % 1
          const point = stageFlowPoint(layout, milestone, progress)
          const segmentStart = progress < 0.5 ? 0 : 0.5
          const tailProgress = Math.max(segmentStart, progress - 0.035)
          const tail = stageFlowPoint(layout, milestone, tailProgress)
          if (progress > segmentStart) {
            graphics.moveTo(tail.x, tail.y).lineTo(point.x, point.y).stroke({
              width: 1.5,
              color,
              alpha: 0.45,
            })
          }
          graphics.circle(point.x, point.y, 3.2).fill({ color, alpha: 0.9 })
        },
      )
      return
    }

    const isPrimaryEdge =
      focusedMilestoneKey === null
        ? milestoneIndex === 0
        : milestone.key === focusedMilestoneKey
    const pulseCount = isPrimaryEdge ? 2 : 1
    const edgeColor =
      milestone.visualState === 'failed'
        ? stateColors('failed').accent
        : isPrimaryEdge
          ? ambientColor
          : isPaper
            ? 0x7c786c
            : 0x94a3b8
    const baseDotAlpha = isPrimaryEdge
      ? isPaper
        ? 0.36
        : 0.32
      : isPaper
        ? 0.2
        : 0.16
    const baseTailAlpha = baseDotAlpha * 0.5

    EffectArray.forEach(
      EffectArray.makeBy(pulseCount, index => index),
      pulseIndex => {
        const progress =
          (now / AMBIENT_TRAVERSAL_MS +
            milestoneIndex * 0.23 +
            pulseIndex / pulseCount) %
          1
        const fade = ambientEndpointFade(progress)
        if (fade <= 0.02) {
          return
        }
        const point = stageFlowPoint(layout, milestone, progress)
        const segmentStart = progress < 0.5 ? 0 : 0.5
        const tailProgress = Math.max(segmentStart, progress - 0.032)
        const tail = stageFlowPoint(layout, milestone, tailProgress)
        graphics
          .moveTo(tail.x, tail.y)
          .lineTo(point.x, point.y)
          .stroke({
            width: isPrimaryEdge ? 1.25 : 1,
            color: edgeColor,
            alpha: baseTailAlpha * fade,
          })
        graphics
          .circle(point.x, point.y, isPrimaryEdge ? 2.1 : 1.6)
          .fill({ color: edgeColor, alpha: baseDotAlpha * fade })
      },
    )

    if (
      burstActive &&
      receiptBurst !== null &&
      (receiptBurst.targetMilestoneId === null ||
        milestone.milestoneId === receiptBurst.targetMilestoneId)
    ) {
      const burstColor = isPaper ? 0x3f5237 : 0x34d399
      EffectArray.forEach(
        EffectArray.makeBy(4, index => index),
        packetIndex => {
          const staggered = burstProgress * 1.25 - packetIndex * 0.08
          if (staggered <= 0 || staggered >= 1) {
            return
          }
          const mappedProgress =
            receiptBurst.direction === 'to-milestone'
              ? staggered * 0.5
              : receiptBurst.direction === 'to-settlement'
                ? 0.5 + staggered * 0.5
                : staggered
          const fade = Math.sin(Math.PI * staggered)
          const point = stageFlowPoint(layout, milestone, mappedProgress)
          const segmentStart = mappedProgress < 0.5 ? 0 : 0.5
          const tailProgress = Math.max(segmentStart, mappedProgress - 0.045)
          const tail = stageFlowPoint(layout, milestone, tailProgress)
          if (mappedProgress > segmentStart) {
            graphics
              .moveTo(tail.x, tail.y)
              .lineTo(point.x, point.y)
              .stroke({ width: 2, color: burstColor, alpha: 0.55 * fade })
          }
          graphics
            .circle(point.x, point.y, 3.4)
            .fill({ color: burstColor, alpha: 0.92 * fade })
        },
      )
    }
  })
}

// MOUNT DEFINITION

/**
 * Foldkit Mount attaching a PixiJS v8 WebGL stage to `.escrow-stage-wrap`.
 * Observes `data-escrow-snapshot` mutations, container resizes, and DevTools `viewStateChanges`.
 */
export const MountEscrowStage = Mount.define('MountEscrowStage', {
  messages: [Message.CompletedMountEscrowStage],
  execute: ({ element, viewStateChanges }) =>
    Effect.gen(function* () {
      let disposed = false
      let initialized = false
      let svgFallbackActive = false
      let viewState: 'Live' | 'Paused' = 'Live'
      let pageVisible =
        typeof document === 'undefined' || document.visibilityState !== 'hidden'
      let reducedMotion = prefersReducedMotion()
      let rafId: number | null = null
      let resizeRafId: number | null = null
      let pendingResizeWidth = 0
      let pendingResizeHeight = 0
      let lastRenderAt = 0
      let currentWidth = 0
      let currentHeight = 0
      let currentLayout: Option.Option<StageLayout> = Option.none()
      let previousSnapshot: Option.Option<EscrowStageSnapshot> = Option.none()
      let currentSnapshot: Option.Option<EscrowStageSnapshot> =
        parseEscrowStageSnapshot(element.getAttribute('data-escrow-snapshot'))
      let receiptBurst: ReceiptPacketBurst | null = null
      let highlightedMilestoneKey: string | null = null
      let hoveredStageMilestoneKey: string | null = null
      let selectedTimer: ReturnType<typeof setTimeout> | null = null

      const nodeEntries = new Map<string, NodeVisualEntry>()
      const exitingEntries = new Set<NodeVisualEntry>()
      const activePortals = new Set<{
        readonly host: HTMLElement
        readonly timerId: number
      }>()

      const cancelRaf = (): void => {
        if (rafId !== null && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(rafId)
          rafId = null
        }
        if (
          resizeRafId !== null &&
          typeof cancelAnimationFrame === 'function'
        ) {
          cancelAnimationFrame(resizeRafId)
          resizeRafId = null
        }
      }

      const clearAllPortals = (): void => {
        activePortals.forEach(entry => {
          clearTimeout(entry.timerId)
          entry.host.remove()
        })
        activePortals.clear()
      }

      const activateSvgFallback = (): void => {
        svgFallbackActive = true
        cancelRaf()
        clearAllPortals()
        element.removeAttribute('data-stage-ready')
        element.setAttribute('data-stage-fallback', 'true')
      }

      const teardownNodes = (): void => {
        nodeEntries.forEach(disposeNodeEntry)
        nodeEntries.clear()
        exitingEntries.forEach(disposeNodeEntry)
        exitingEntries.clear()
      }

      yield* Effect.acquireRelease(
        Effect.sync(() => {
          disposed = false
          return () => {
            disposed = true
            cancelRaf()
            clearAllPortals()
            teardownNodes()
          }
        }),
        cleanup => Effect.sync(cleanup),
      )

      if (reducedMotion) {
        activateSvgFallback()
        return Message.CompletedMountEscrowStage()
      }

      const maybeApp = yield* Effect.acquireRelease(
        Effect.tryPromise({
          try: async () => {
            const app = new Application()
            const ok = await tryAppInit(app, resolveDevicePixelRatio())
            if (!ok) {
              return Option.none<Application>()
            }
            if (disposed) {
              tryDestroyApplication(app, true)
              return Option.none<Application>()
            }
            if (app.renderer.type !== RendererType.WEBGL) {
              tryDestroyApplication(app, true)
              return Option.none<Application>()
            }
            if (!(app.canvas instanceof HTMLCanvasElement)) {
              tryDestroyApplication(app, true)
              return Option.none<Application>()
            }
            initialized = true
            app.ticker.stop()
            app.stage.sortableChildren = true
            app.canvas.style.position = 'absolute'
            app.canvas.style.top = '0'
            app.canvas.style.left = '0'
            app.canvas.style.pointerEvents = 'none'
            app.canvas.className = 'escrow-stage-webgl'
            app.canvas.setAttribute('aria-hidden', 'true')
            element.appendChild(app.canvas)
            element.removeAttribute('data-stage-fallback')
            element.setAttribute('data-stage-ready', 'true')
            return Option.some(app)
          },
          catch: () => 'webgl-init-failed',
        }).pipe(
          Effect.catch(() => Effect.sync(() => Option.none<Application>())),
        ),
        maybeCreated =>
          Effect.sync(() => {
            disposed = true
            cancelRaf()
            clearAllPortals()
            teardownNodes()
            Option.match(maybeCreated, {
              onNone: EffectFunction.constVoid,
              onSome: app => {
                tryDestroyApplication(app, initialized)
                initialized = false
              },
            })
          }),
      )

      if (Option.isNone(maybeApp)) {
        activateSvgFallback()
        return Message.CompletedMountEscrowStage()
      }

      const app = maybeApp.value
      const canRenderStage = (): boolean => {
        if (isRendererReady(app)) {
          return true
        }
        activateSvgFallback()
        return false
      }
      const edgesLayer = new Container()
      edgesLayer.zIndex = 0
      const flowLayer = new Container()
      flowLayer.zIndex = 5
      const flowGraphics = new Graphics()
      flowLayer.addChild(flowGraphics)
      const nodesLayer = new Container()
      nodesLayer.zIndex = 10
      const overlayLayer = new Container()
      overlayLayer.zIndex = 20
      app.stage.addChild(edgesLayer, flowLayer, nodesLayer, overlayLayer)

      const txBadgeGraphics = new Graphics()
      const txBadgeText = new Text({
        text: '',
        style: {
          fontFamily: "'JetBrains Mono', 'IBM Plex Mono', monospace",
          fontSize: 10,
          fontWeight: '600',
          fill: '#f1efe8',
        },
      })
      overlayLayer.addChild(txBadgeGraphics, txBadgeText)

      const spawnCompletionRingPortal = (
        target: CompletionRingTarget,
        layout: StageLayout,
      ): void => {
        if (
          disposed ||
          reducedMotion ||
          typeof document === 'undefined' ||
          document.body == null
        ) {
          return
        }
        const hostRect = element.getBoundingClientRect()
        const matchingBox =
          target.milestoneId !== null
            ? EffectArray.findFirst(
                layout.milestones,
                box => box.milestoneId === target.milestoneId,
              )
            : Option.none<StageNodeBox>()

        const anchorEl =
          target.milestoneId !== null
            ? element.querySelector(`[data-stage-node="${target.milestoneId}"]`)
            : null

        const coords = Option.match(matchingBox, {
          onSome: box => ({
            cx: box.x + box.width / 2,
            cy: box.y + box.height / 2,
          }),
          onNone: () => {
            if (anchorEl !== null) {
              const r = anchorEl.getBoundingClientRect()
              if (r.width > 0 && r.height > 0) {
                return {
                  cx: r.left - hostRect.left + r.width / 2,
                  cy: r.top - hostRect.top + r.height / 2,
                }
              }
            }
            return {
              cx: layout.settlement.x + layout.settlement.width / 2,
              cy: layout.settlement.y + layout.settlement.height / 2,
            }
          },
        })

        const portalHost = document.createElement('div')
        portalHost.className = 'escrow-stage-completion-ring'
        portalHost.style.position = 'absolute'
        portalHost.style.inset = '0'
        portalHost.style.zIndex = '2'
        portalHost.style.pointerEvents = 'none'
        portalHost.setAttribute('data-completion-ring-portal', target.key)

        const svgNs = 'http://www.w3.org/2000/svg'
        const svg = document.createElementNS(svgNs, 'svg')
        svg.setAttribute('width', '100%')
        svg.setAttribute('height', '100%')
        svg.setAttribute('aria-hidden', 'true')

        const ring = document.createElementNS(svgNs, 'circle')
        ring.setAttribute('cx', String(coords.cx))
        ring.setAttribute('cy', String(coords.cy))
        ring.setAttribute('r', '4')
        ring.setAttribute('fill', 'none')
        ring.setAttribute('stroke', '#34d399')
        ring.setAttribute('stroke-width', '2')
        ring.setAttribute('opacity', '0.6')

        const animRadius = document.createElementNS(svgNs, 'animate')
        animRadius.setAttribute('attributeName', 'r')
        animRadius.setAttribute('from', '4')
        animRadius.setAttribute('to', '40')
        animRadius.setAttribute('dur', '2s')
        animRadius.setAttribute('fill', 'freeze')

        const animOpacity = document.createElementNS(svgNs, 'animate')
        animOpacity.setAttribute('attributeName', 'opacity')
        animOpacity.setAttribute('from', '0.6')
        animOpacity.setAttribute('to', '0')
        animOpacity.setAttribute('dur', '2.5s')
        animOpacity.setAttribute('fill', 'freeze')

        ring.appendChild(animRadius)
        ring.appendChild(animOpacity)

        tryAnimateCircle(
          ring,
          [
            { r: '4px', opacity: 0.6 },
            { r: '40px', opacity: 0 },
          ],
          2000,
          'cubic-bezier(0.23, 1, 0.32, 1)',
        )

        svg.appendChild(ring)
        portalHost.appendChild(svg)
        element.appendChild(portalHost)

        const portalRecord = {
          host: portalHost,
          timerId: setTimeout(() => {
            portalHost.remove()
            activePortals.delete(portalRecord)
          }, 2500),
        }
        activePortals.add(portalRecord)
      }

      const syncSceneNodes = (
        layout: StageLayout,
        snapshot: EscrowStageSnapshot,
        now: number,
      ): void => {
        const allBoxes: Array<StageNodeBox> = [
          layout.pool,
          ...layout.milestones,
          layout.settlement,
        ]
        const activeKeys = new Set(EffectArray.map(allBoxes, box => box.key))

        nodeEntries.forEach((entry, key) => {
          if (!activeKeys.has(key)) {
            entry.exiting = true
            entry.exitStartedAt = now
            exitingEntries.add(entry)
            nodeEntries.delete(key)
          }
        })

        allBoxes.forEach(box => {
          const existing = nodeEntries.get(box.key)
          if (existing === undefined) {
            const created = createNodeEntry(box, snapshot.theme, now)
            rebuildNodeGeometry(created, box, snapshot.theme)
            nodesLayer.addChild(created.container)
            nodeEntries.set(box.key, created)
            return
          }
          if (existing.cachedState !== box.visualState) {
            existing.stateEnteredAt = now
            if (existing.cachedState === 'running') {
              existing.sweepFallbackGraphics.clear()
            }
            if (existing.cachedState === 'completed') {
              clearNodeBlurFilter(existing)
            }
          }
          existing.targetX = box.x
          existing.targetY = box.y
          existing.container.pivot.set(box.width / 2, box.height / 2)
          existing.container.position.set(
            box.x + box.width / 2,
            box.y + box.height / 2,
          )
          const needsRebuild =
            existing.cachedWidth !== box.width ||
            existing.cachedHeight !== box.height ||
            existing.cachedState !== box.visualState ||
            existing.cachedTheme !== snapshot.theme ||
            existing.cachedTitle !== box.title ||
            existing.cachedMetric !== box.subtitle ||
            existing.cachedProgress !== box.progressRatio
          if (needsRebuild) {
            rebuildNodeGeometry(existing, box, snapshot.theme)
          }
        })

        drawConnectors(edgesLayer, layout, snapshot)

        if (snapshot.transaction.tag === 'Idle') {
          overlayLayer.visible = false
        } else {
          overlayLayer.visible = true
          const txColors = stateColors(snapshot.transaction.visualState)
          const palette = paletteForTheme(snapshot.theme)
          const textW = Math.round(
            estimateTextWidth(snapshot.transaction.label, 10) + 18,
          )
          const pillW = Math.min(layout.width - 24, Math.max(96, textW))
          const pillX = layout.width - pillW - 14
          const pillY = 8
          txBadgeGraphics.clear()
          txBadgeGraphics
            .rect(pillX, pillY, pillW, 20)
            .fill({
              color: cardFillForState(
                snapshot.transaction.visualState,
                palette,
              ),
              alpha: 0.96,
            })
            .stroke({ width: 1, color: txColors.border })
          txBadgeText.text = snapshot.transaction.label
          txBadgeText.style.fill = palette.textPrimary
          txBadgeText.position.set(pillX + 9, pillY + 4)
        }
      }

      const animateFrame = (now: number): boolean => {
        if (disposed || svgFallbackActive) {
          return false
        }
        if (!canRenderStage()) {
          return false
        }
        let needsBurst = false
        let needsSteadySweep = false
        const maybeAmbientFocusKey =
          Option.isSome(currentSnapshot) && Option.isSome(currentLayout)
            ? resolveAmbientFocusKey(currentSnapshot.value, currentLayout.value)
            : Option.none<string>()
        const ambientFocusKey = Option.getOrUndefined(maybeAmbientFocusKey)
        const ambientColor = Option.match(currentSnapshot, {
          onNone: () => 0x34d399,
          onSome: snapshot => ambientAccentColor(snapshot, snapshot.theme),
        })
        const heartbeatAlpha = ambientHeartbeatAlpha(now)

        exitingEntries.forEach(entry => {
          const elapsed = now - entry.exitStartedAt
          const progress = Math.min(1, elapsed / 260)
          const alpha = reducedMotion ? 0 : 1 - progress
          entry.container.alpha = alpha
          entry.container.scale.set(Math.max(0.85, 1 - progress * 0.15))
          if (elapsed >= 260 || alpha < 0.04) {
            exitingEntries.delete(entry)
            disposeNodeEntry(entry)
          } else {
            needsBurst = true
          }
        })

        const drawAmbientHeartbeat = (entry: NodeVisualEntry): void => {
          entry.glowGraphics
            .clear()
            .rect(-2, -2, entry.cachedWidth + 4, entry.cachedHeight + 4)
            .stroke({
              width: 1.5,
              color: ambientColor,
              alpha: heartbeatAlpha,
            })
        }

        nodeEntries.forEach(entry => {
          const elapsed = now - entry.stateEnteredAt
          const elapsedSec = elapsed / 1000
          const state = entry.cachedState
          const colors = stateColors(state)
          const baseX = entry.targetX + entry.cachedWidth / 2
          const baseY = entry.targetY + entry.cachedHeight / 2
          const isAmbientFocus =
            ambientFocusKey !== undefined && entry.key === ambientFocusKey
          const isLinkedHighlight =
            (highlightedMilestoneKey !== null &&
              entry.key === highlightedMilestoneKey) ||
            (hoveredStageMilestoneKey !== null &&
              entry.key === hoveredStageMilestoneKey)

          entry.shockwaveGraphics.clear()
          entry.badgeText.visible = false

          if (reducedMotion) {
            entry.container.position.set(baseX, baseY)
            entry.container.rotation = 0
            entry.container.scale.set(1)
            entry.container.alpha = 1
            entry.glowGraphics.clear()
            entry.sweepFallbackGraphics.clear()
            clearNodeBlurFilter(entry)
            return
          }

          if (state === 'idle') {
            entry.container.position.set(baseX, baseY)
            entry.container.rotation = 0
            entry.container.scale.set(1)
            entry.container.alpha = 1
            entry.sweepFallbackGraphics.clear()
            clearNodeBlurFilter(entry)
            if (isLinkedHighlight) {
              entry.glowGraphics
                .clear()
                .rect(-2, -2, entry.cachedWidth + 4, entry.cachedHeight + 4)
                .stroke({
                  width: 2,
                  color: ambientColor,
                  alpha: 0.72,
                })
            } else if (isAmbientFocus) {
              drawAmbientHeartbeat(entry)
            } else {
              entry.glowGraphics.clear()
            }
            return
          }

          if (state === 'running') {
            needsSteadySweep = true
            const jitterX = Math.sin(elapsed * 0.018) * 0.7
            const jitterY = Math.cos(elapsed * 0.023) * 0.5
            entry.container.position.set(baseX + jitterX, baseY + jitterY)
            entry.container.rotation = Math.sin(elapsed * 0.012) * 0.004
            entry.container.scale.set(0.97)
            entry.container.alpha = Math.min(1, elapsed / 220)
            clearNodeBlurFilter(entry)
            const pulse = 0.5 + Math.sin(elapsed * 0.006) * 0.5
            entry.glowGraphics
              .clear()
              .rect(-2, -2, entry.cachedWidth + 4, entry.cachedHeight + 4)
              .stroke({
                width: 2,
                color: colors.accent,
                alpha: 0.18 + pulse * 0.42,
              })
            const ringProgress = (elapsed % 1_600) / 1_600
            const ringOffset = 3 + ringProgress * 7
            entry.shockwaveGraphics
              .rect(
                -ringOffset,
                -ringOffset,
                entry.cachedWidth + ringOffset * 2,
                entry.cachedHeight + ringOffset * 2,
              )
              .stroke({
                width: 1.5,
                color: colors.accent,
                alpha: (1 - ringProgress) * 0.55,
              })

            renderGraphicsSweepFallback(entry, elapsedSec, colors.accent)
            return
          }

          if (state === 'completed') {
            entry.container.position.set(baseX, baseY)
            entry.container.rotation = 0
            entry.container.alpha = Math.min(1, elapsed / 220)
            entry.sweepFallbackGraphics.clear()
            if (elapsed < 900) {
              needsBurst = true
              const t = Math.min(1, elapsed / 420)
              const popScale = 0.92 + 0.08 * t
              entry.container.scale.set(popScale)
              const blur = ensureNodeBlurFilter(entry)
              blur.strength = Math.max(2, 10 * (1 - t))
              const ringProgress = Math.min(1, elapsed / 850)
              entry.shockwaveGraphics
                .rect(
                  -ringProgress * 12,
                  -ringProgress * 8,
                  entry.cachedWidth + ringProgress * 24,
                  entry.cachedHeight + ringProgress * 16,
                )
                .stroke({
                  width: 1.5,
                  color: colors.accent,
                  alpha: (1 - ringProgress) * 0.65,
                })
            } else {
              entry.container.scale.set(1)
              entry.shockwaveGraphics.clear()
              clearNodeBlurFilter(entry)
              if (isAmbientFocus) {
                drawAmbientHeartbeat(entry)
              } else {
                entry.glowGraphics.clear()
              }
            }
            return
          }

          if (state === 'failed' || state === 'interrupted') {
            clearNodeBlurFilter(entry)
            entry.sweepFallbackGraphics.clear()
            const intensity = state === 'failed' ? 1 : 0.6
            if (elapsed < 720) {
              needsBurst = true
              const decay = Math.exp(-elapsedSec * 5.2) * intensity
              const shakeX = Math.sin(elapsedSec * 55) * 4.5 * decay
              const shakeY = Math.cos(elapsedSec * 42) * 2 * decay
              entry.container.position.set(baseX + shakeX, baseY + shakeY)
              entry.container.rotation =
                Math.sin(elapsedSec * 48) * 0.015 * decay
              entry.container.scale.set(1)
              entry.container.alpha = Math.min(1, elapsed / 180)

              const waveProgress = Math.min(1, elapsed / 680)
              const expand = waveProgress * 20 * intensity
              entry.shockwaveGraphics
                .rect(
                  -expand,
                  -expand * 0.6,
                  entry.cachedWidth + expand * 2,
                  entry.cachedHeight + expand * 1.2,
                )
                .stroke({
                  width: 2 * intensity,
                  color: colors.border,
                  alpha: (1 - waveProgress) * 0.75,
                })

              if (state === 'failed') {
                const glyphIndex =
                  Math.floor(elapsed / 140) % GLITCH_GLYPHS.length
                const glyph = GLITCH_GLYPHS[glyphIndex] ?? '#'
                entry.badgeText.visible = true
                entry.badgeText.text = `${glyph} FAILED`
                entry.badgeText.style.fill = colors.hex
                entry.badgeText.alpha = 1 - waveProgress * 0.2
                entry.badgeText.position.set(
                  entry.cachedWidth - 58,
                  -14 - waveProgress * 18,
                )
              }
            } else {
              entry.container.position.set(baseX, baseY)
              entry.container.rotation = 0
              entry.container.scale.set(1)
              entry.container.alpha = 1
              if (isAmbientFocus) {
                drawAmbientHeartbeat(entry)
              } else {
                entry.glowGraphics.clear()
              }
            }
          }
        })

        if (
          receiptBurst !== null &&
          now - receiptBurst.startedAt >= RECEIPT_BURST_MS
        ) {
          receiptBurst = null
        } else if (receiptBurst !== null) {
          needsBurst = true
        }

        if (reducedMotion) {
          flowGraphics.clear()
        } else if (
          Option.isSome(currentLayout) &&
          Option.isSome(currentSnapshot)
        ) {
          renderStageFlowParticles(
            flowGraphics,
            currentLayout.value,
            currentSnapshot.value,
            now,
            maybeAmbientFocusKey,
            receiptBurst,
          )
        }

        if (!safeRenderStage(app)) {
          activateSvgFallback()
          return false
        }
        lastRenderAt = now

        const needsAmbient = Option.isSome(currentLayout)
        return (
          !reducedMotion && (needsBurst || needsSteadySweep || needsAmbient)
        )
      }

      const scheduleRender = (forceBurst = false): void => {
        if (
          disposed ||
          svgFallbackActive ||
          !pageVisible ||
          reducedMotion ||
          viewState === 'Paused'
        ) {
          return
        }
        if (!canRenderStage()) {
          return
        }
        if (rafId !== null) {
          return
        }
        if (typeof requestAnimationFrame !== 'function') {
          animateFrame(Date.now())
          return
        }
        rafId = requestAnimationFrame(timestamp => {
          rafId = null
          if (
            disposed ||
            svgFallbackActive ||
            !pageVisible ||
            reducedMotion ||
            viewState === 'Paused'
          ) {
            return
          }
          if (!canRenderStage()) {
            return
          }
          const isBurstOnly =
            forceBurst ||
            exitingEntries.size > 0 ||
            (receiptBurst !== null &&
              timestamp - receiptBurst.startedAt < RECEIPT_BURST_MS)
          const anyBurstWindow = Array.from(nodeEntries.values()).some(
            entry => {
              const elapsed = timestamp - entry.stateEnteredAt
              return (
                (entry.cachedState === 'completed' && elapsed < 900) ||
                ((entry.cachedState === 'failed' ||
                  entry.cachedState === 'interrupted') &&
                  elapsed < 720)
              )
            },
          )
          const anyRunning = Array.from(nodeEntries.values()).some(
            entry => entry.cachedState === 'running',
          )
          const minIntervalMs =
            isBurstOnly || anyBurstWindow
              ? 0
              : anyRunning
                ? 33
                : AMBIENT_FRAME_INTERVAL_MS
          if (minIntervalMs > 0 && timestamp - lastRenderAt < minIntervalMs) {
            scheduleRender(false)
            return
          }
          const keepRunning = animateFrame(timestamp)
          if (keepRunning && !disposed && viewState === 'Live') {
            scheduleRender(false)
          }
        })
      }

      const applySnapshot = (
        next: EscrowStageSnapshot,
        targetWidth?: number,
      ): void => {
        if (disposed || svgFallbackActive || !canRenderStage()) {
          return
        }
        const width =
          targetWidth !== undefined && targetWidth > 0
            ? targetWidth
            : element.clientWidth > 0
              ? element.clientWidth
              : currentWidth > 0
                ? currentWidth
                : 640
        const layout = computeStageLayout(width, 220, next)
        if (layout.width !== currentWidth || layout.height !== currentHeight) {
          currentWidth = layout.width
          currentHeight = layout.height
          app.renderer.resize(
            layout.width,
            layout.height,
            resolveDevicePixelRatio(),
          )
          if (element instanceof HTMLElement) {
            element.style.minHeight = `${layout.height}px`
          }
        }
        currentLayout = Option.some(layout)
        syncSceneNodes(layout, next, performance.now())

        const transitions = detectCompletionTransitions(previousSnapshot, next)
        transitions.forEach(target => {
          spawnCompletionRingPortal(target, layout)
        })
        const wasNotConfirmed = Option.match(previousSnapshot, {
          onNone: () => false,
          onSome: prev => prev.transaction.tag !== 'Confirmed',
        })
        if (wasNotConfirmed && next.transaction.tag === 'Confirmed') {
          const intentTag = next.transaction.intentTag
          const direction: ReceiptPacketBurst['direction'] =
            intentTag === 'Release' ||
            intentTag === 'Withdraw' ||
            intentTag === 'ClaimRefund'
              ? 'to-settlement'
              : intentTag === 'Contribute' ||
                  intentTag === 'Deliver' ||
                  intentTag === 'Object'
                ? 'to-milestone'
                : 'all'
          receiptBurst = {
            startedAt: performance.now(),
            targetMilestoneId: next.transaction.targetMilestoneId,
            direction,
          }
        }
        previousSnapshot = Option.some(next)

        if (reducedMotion) {
          cancelRaf()
          animateFrame(performance.now())
          return
        }
        scheduleRender(true)
      }

      const applySnapshotFromElement = (): void => {
        const maybeNext = parseEscrowStageSnapshot(
          element.getAttribute('data-escrow-snapshot'),
        )
        currentSnapshot = maybeNext
        Option.match(maybeNext, {
          onNone: EffectFunction.constVoid,
          onSome: snapshot => {
            applySnapshot(snapshot)
          },
        })
      }

      const applyResizeNow = (width: number, height: number): void => {
        if (
          disposed ||
          svgFallbackActive ||
          !canRenderStage() ||
          !Number.isFinite(width) ||
          width <= 0
        ) {
          return
        }
        const nextW = Math.max(1, Math.round(width))
        const nextH = Math.max(220, Math.round(height))
        if (nextW === currentWidth && nextH === currentHeight) {
          return
        }
        Option.match(currentSnapshot, {
          onNone: () => {
            currentWidth = nextW
            currentHeight = nextH
            app.renderer.resize(nextW, nextH, resolveDevicePixelRatio())
          },
          onSome: snapshot => {
            applySnapshot(snapshot, nextW)
          },
        })
      }

      const handleResize = (width: number, height: number): void => {
        if (
          disposed ||
          svgFallbackActive ||
          !Number.isFinite(width) ||
          width <= 0
        ) {
          return
        }
        pendingResizeWidth = width
        pendingResizeHeight = height
        if (typeof requestAnimationFrame !== 'function') {
          applyResizeNow(width, height)
          return
        }
        if (resizeRafId !== null) {
          return
        }
        resizeRafId = requestAnimationFrame(() => {
          resizeRafId = null
          applyResizeNow(pendingResizeWidth, pendingResizeHeight)
        })
      }

      yield* Effect.acquireRelease(
        Effect.sync(() => {
          if (typeof document === 'undefined') {
            return () => {}
          }
          const onVisibilityChange = (): void => {
            pageVisible = document.visibilityState !== 'hidden'
            if (pageVisible) {
              applySnapshotFromElement()
            } else {
              cancelRaf()
            }
          }
          document.addEventListener('visibilitychange', onVisibilityChange)
          return () => {
            document.removeEventListener('visibilitychange', onVisibilityChange)
          }
        }),
        cleanup => Effect.sync(cleanup),
      )

      yield* Effect.forkScoped(
        Stream.runForEach(viewStateChanges, nextViewState =>
          Effect.sync(() => {
            viewState = nextViewState
            if (nextViewState === 'Paused') {
              cancelRaf()
            } else {
              applySnapshotFromElement()
            }
          }),
        ),
      )

      yield* Effect.acquireRelease(
        Effect.sync(() => {
          if (
            typeof window === 'undefined' ||
            typeof window.matchMedia !== 'function'
          ) {
            return Option.none<{
              readonly mql: MediaQueryList
              readonly onChange: (event: MediaQueryListEvent) => void
            }>()
          }
          const mql = window.matchMedia('(prefers-reduced-motion: reduce)')
          reducedMotion = prefersReducedMotion()
          const onChange = (): void => {
            reducedMotion = prefersReducedMotion()
            if (reducedMotion) {
              cancelRaf()
              animateFrame(performance.now())
            } else {
              scheduleRender(true)
            }
          }
          mql.addEventListener('change', onChange)
          return Option.some({ mql, onChange })
        }),
        maybeMedia =>
          Effect.sync(() => {
            Option.match(maybeMedia, {
              onNone: EffectFunction.constVoid,
              onSome: ({ mql, onChange }) => {
                mql.removeEventListener('change', onChange)
              },
            })
          }),
      )

      yield* Effect.acquireRelease(
        Effect.sync(() => {
          if (typeof ResizeObserver === 'undefined') {
            return Option.none<ResizeObserver>()
          }
          const observer = new ResizeObserver(entries => {
            if (disposed) {
              return
            }
            const first = entries[0]
            const rect =
              first !== undefined
                ? first.contentRect
                : element.getBoundingClientRect()
            handleResize(rect.width, rect.height)
          })
          observer.observe(element)
          const initialRect = element.getBoundingClientRect()
          handleResize(initialRect.width, initialRect.height)
          return Option.some(observer)
        }),
        maybeObserver =>
          Effect.sync(() => {
            Option.match(maybeObserver, {
              onNone: EffectFunction.constVoid,
              onSome: observer => observer.disconnect(),
            })
          }),
      )

      yield* Effect.acquireRelease(
        Effect.sync(() => {
          if (typeof MutationObserver === 'undefined') {
            return Option.none<MutationObserver>()
          }
          const syncHighlightFromElement = (): void => {
            const raw = element.getAttribute('data-highlighted-milestone') ?? ''
            highlightedMilestoneKey = raw !== '' ? `milestone-${raw}` : null
            scheduleRender(true)
          }
          const observer = new MutationObserver(mutations => {
            if (disposed || viewState === 'Paused') {
              return
            }
            const snapshotChanged = mutations.some(
              mutation =>
                mutation.type === 'attributes' &&
                mutation.attributeName === 'data-escrow-snapshot',
            )
            const highlightChanged = mutations.some(
              mutation =>
                mutation.type === 'attributes' &&
                mutation.attributeName === 'data-highlighted-milestone',
            )
            if (snapshotChanged) {
              applySnapshotFromElement()
            } else if (highlightChanged) {
              syncHighlightFromElement()
            }
          })
          observer.observe(element, {
            attributes: true,
            attributeFilter: [
              'data-escrow-snapshot',
              'data-highlighted-milestone',
            ],
          })
          syncHighlightFromElement()
          return Option.some(observer)
        }),
        maybeObserver =>
          Effect.sync(() => {
            Option.match(maybeObserver, {
              onNone: EffectFunction.constVoid,
              onSome: observer => observer.disconnect(),
            })
          }),
      )

      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const hitTestMilestone = (
            event: PointerEvent,
          ): StageNodeBox | undefined => {
            if (Option.isNone(currentLayout)) {
              return undefined
            }
            const bounds = element.getBoundingClientRect()
            const x = event.clientX - bounds.left
            const y = event.clientY - bounds.top
            return currentLayout.value.milestones.find(
              box =>
                box.milestoneId !== null &&
                x >= box.x &&
                x <= box.x + box.width &&
                y >= box.y &&
                y <= box.y + box.height,
            )
          }

          const onPointerMove = (event: Event): void => {
            if (
              disposed ||
              svgFallbackActive ||
              !(event instanceof PointerEvent)
            ) {
              return
            }
            const hit = hitTestMilestone(event)
            const nextKey = hit !== undefined ? hit.key : null
            if (element instanceof HTMLElement) {
              element.style.cursor = nextKey !== null ? 'pointer' : ''
            }
            if (nextKey !== hoveredStageMilestoneKey) {
              hoveredStageMilestoneKey = nextKey
              scheduleRender(true)
            }
          }

          const onPointerLeave = (): void => {
            if (element instanceof HTMLElement) {
              element.style.cursor = ''
            }
            if (hoveredStageMilestoneKey !== null) {
              hoveredStageMilestoneKey = null
              scheduleRender(true)
            }
          }

          const onPointerDown = (event: Event): void => {
            if (
              disposed ||
              svgFallbackActive ||
              !(event instanceof PointerEvent)
            ) {
              return
            }
            const hit = hitTestMilestone(event)
            if (hit === undefined || hit.milestoneId === null) {
              return
            }
            const target = document.getElementById(
              `milestone-entry-${hit.milestoneId}`,
            )
            if (target !== null) {
              target.scrollIntoView({
                behavior: reducedMotion ? 'auto' : 'smooth',
                block: 'center',
              })
              target.classList.add('is-stage-selected')
              if (selectedTimer !== null) {
                clearTimeout(selectedTimer)
              }
              selectedTimer = setTimeout(() => {
                selectedTimer = null
                target.classList.remove('is-stage-selected')
              }, 1_200)
            }
          }

          element.addEventListener('pointermove', onPointerMove, {
            passive: true,
          })
          element.addEventListener('pointerleave', onPointerLeave, {
            passive: true,
          })
          element.addEventListener('pointerdown', onPointerDown, {
            passive: true,
          })

          return () => {
            if (selectedTimer !== null) {
              clearTimeout(selectedTimer)
              selectedTimer = null
            }
            element.removeEventListener('pointermove', onPointerMove)
            element.removeEventListener('pointerleave', onPointerLeave)
            element.removeEventListener('pointerdown', onPointerDown)
          }
        }),
        cleanup => Effect.sync(cleanup),
      )

      if (Option.isNone(currentLayout)) {
        applySnapshotFromElement()
      }

      return Message.CompletedMountEscrowStage()
    }),
})

// VIEW & REDUCED-MOTION / NO-WEBGL FALLBACK

const fallbackColorForState = (state: StageVisualState): string =>
  stateColors(state).hex

const renderFallbackSvg = (
  snapshot: EscrowStageSnapshot,
  h: HtmlBuilder<Message>,
): Html => {
  const layout = computeStageLayout(720, 188, snapshot)
  const connectorStroke = snapshot.theme === 'paper' ? '#bab4a4' : '#334155'
  const cardFill = snapshot.theme === 'paper' ? '#fbf7ec' : '#0b0b0c'
  const textFill = snapshot.theme === 'paper' ? '#1b1d18' : '#f1efe8'
  const mutedFill = snapshot.theme === 'paper' ? '#5f6358' : '#9ca3af'

  const renderSvgNode = (box: StageNodeBox, key: string): Html => {
    const stroke = fallbackColorForState(box.visualState)
    return h.keyed('g')(
      key,
      [h.DataAttribute('stage-node', String(box.milestoneId ?? box.key))],
      [
        h.rect([
          h.X(String(box.x)),
          h.Y(String(box.y)),
          h.Width(String(box.width)),
          h.Height(String(box.height)),
          h.Fill(cardFill),
          h.Stroke(stroke),
          h.StrokeWidth(box.visualState === 'idle' ? '1' : '1.5'),
        ]),
        h.rect([
          h.X(String(box.x)),
          h.Y(String(box.y)),
          h.Width('3'),
          h.Height(String(box.height)),
          h.Fill(stroke),
        ]),
        h.text(
          [
            h.X(String(box.x + 12)),
            h.Y(String(box.y + 20)),
            h.Fill(textFill),
            h.FontSize('11'),
            h.FontWeight('600'),
          ],
          [box.title],
        ),
        h.text(
          [
            h.X(String(box.x + 12)),
            h.Y(String(box.y + 38)),
            h.Fill(mutedFill),
            h.FontSize('10'),
          ],
          [box.subtitle],
        ),
      ],
    )
  }

  const connectors = EffectArray.map(layout.milestones, mBox => {
    const stroke =
      mBox.visualState === 'idle'
        ? connectorStroke
        : fallbackColorForState(mBox.visualState)
    return h.keyed('g')(
      `edge-${mBox.key}`,
      [],
      [
        h.line([
          h.X1(String(layout.pool.x + layout.pool.width)),
          h.Y1(String(layout.pool.y + layout.pool.height / 2)),
          h.X2(String(mBox.x)),
          h.Y2(String(mBox.y + mBox.height / 2)),
          h.Stroke(stroke),
          h.StrokeWidth('1.5'),
        ]),
        h.line([
          h.X1(String(mBox.x + mBox.width)),
          h.Y1(String(mBox.y + mBox.height / 2)),
          h.X2(String(layout.settlement.x)),
          h.Y2(String(layout.settlement.y + layout.settlement.height / 2)),
          h.Stroke(stroke),
          h.StrokeWidth('1.5'),
        ]),
      ],
    )
  })

  return h.svg(
    [
      h.Class('escrow-stage-svg'),
      h.ViewBox(`0 0 ${layout.width} ${layout.height}`),
      h.Role('img'),
      h.AriaLabel(
        `Escrow stage: ${snapshot.poolAmountEth} of ${snapshot.goalAmountEth} ETH across ${snapshot.milestones.length} milestones`,
      ),
    ],
    [
      ...connectors,
      renderSvgNode(layout.pool, 'svg-pool'),
      ...EffectArray.map(layout.milestones, box =>
        renderSvgNode(box, `svg-${box.key}`),
      ),
      renderSvgNode(layout.settlement, 'svg-settlement'),
    ],
  )
}

/**
 * Renders the Escrow Stage container with `MountEscrowStage`, live `data-escrow-snapshot`,
 * and accessible SVG/HTML fallback summary when WebGL is unavailable or reduced motion is preferred.
 */
export const escrowStageView = (
  model: Model,
  detail: CampaignDetail,
  h: HtmlBuilder<Message>,
): Html => {
  const snapshot = buildEscrowStageSnapshot(
    detail,
    model.transaction,
    model.theme,
  )
  const isRefund = isDonorRefundPath(snapshot)

  return h.keyed('section')(
    `escrow-stage-${model.motion}`,
    [
      h.Class('escrow-stage-wrap'),
      h.Role('region'),
      h.AriaLabel('Escrow flow stage'),
      h.OnMount(MountEscrowStage()),
      h.DataAttribute('escrow-snapshot', JSON.stringify(snapshot)),
      h.DataAttribute('stage-state', snapshot.visualState),
      h.DataAttribute('theme', snapshot.theme),
      h.DataAttribute('motion', model.motion),
      h.DataAttribute(
        'highlighted-milestone',
        Option.match(model.maybeHighlightedMilestoneId, {
          onNone: () => '',
          onSome: id => String(id),
        }),
      ),
    ],
    [
      h.span([h.Class('corner-bracket cb-tl'), h.AriaHidden(true)]),
      h.span([h.Class('corner-bracket cb-tr'), h.AriaHidden(true)]),
      h.span([h.Class('corner-bracket cb-bl'), h.AriaHidden(true)]),
      h.span([h.Class('corner-bracket cb-br'), h.AriaHidden(true)]),
      h.canvas([
        h.Class('escrow-stage-dot-grid'),
        h.AriaHidden(true),
        h.OnMount(MountDotGrid()),
      ]),
      h.div(
        [h.Class('escrow-stage-fallback')],
        [
          h.div(
            [h.Class('escrow-stage-fallback-header')],
            [
              h.span(
                [h.Class('escrow-stage-pool-stat')],
                [
                  `Raised ${snapshot.poolAmountEth} / ${snapshot.goalAmountEth} ETH · Deposit ${snapshot.lockedDepositEth} ETH`,
                ],
              ),
              h.span(
                [h.Class('escrow-stage-settlement-stat')],
                [
                  isRefund
                    ? `Donor refund ${snapshot.donorContributionEth} ETH`
                    : `Creator credit ${snapshot.creatorCreditEth} ETH`,
                ],
              ),
              snapshot.transaction.tag === 'Idle'
                ? h.empty
                : h.span(
                    [h.Class('escrow-stage-tx-stat')],
                    [snapshot.transaction.label],
                  ),
            ],
          ),
          renderFallbackSvg(snapshot, h),
          h.ul(
            [h.Class('escrow-stage-fallback-list')],
            EffectArray.map(snapshot.milestones, node =>
              h.keyed('li')(
                `fallback-node-${node.id}`,
                [
                  h.Class(`escrow-stage-node stage-state-${node.visualState}`),
                  h.DataAttribute('stage-node', String(node.id)),
                ],
                [
                  h.span([h.Class('escrow-stage-node-label')], [node.label]),
                  h.span(
                    [h.Class('escrow-stage-node-status')],
                    [`${node.statusTag} · ${node.quorumPercent}% obj`],
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    ],
  )
}
