import { Array as EffectArray, Option, Schema } from 'effect'

import {
  Address,
  type CampaignDetail,
  type CampaignListing,
  CampaignStatus,
  CreateCampaignValidation,
  type CreateForm,
  EvidenceDraft,
  EvidenceHash,
  type FactoryInfo,
  type FormError,
  type Milestone,
  MilestoneStatus,
  type Model,
  type ProofStepId,
  TransactionIntent,
  TransactionState,
  type WalletSnapshot,
  WalletState,
} from './model'

type CampaignAddress = typeof Address.Type
type DeliveryEvidenceHash = typeof EvidenceHash.Type

const WEI_PER_ETH = 10n ** 18n
const UINT96_MAX = (1n << 96n) - 1n
const UINT64_MAX = (1n << 64n) - 1n
const UINT32_MAX = (1n << 32n) - 1n
const SECONDS_PER_DAY = 86_400n

const decodeEvidenceHash = Schema.decodeUnknownOption(EvidenceHash)

/**
 * Parses a non-negative decimal ETH amount into wei without floating point.
 * @param input User-entered decimal string.
 */
export const parseEth = (input: string): Option.Option<bigint> => {
  const value = input.trim()
  if (!/^\d+(?:\.\d{0,18})?$/.test(value)) {
    return Option.none()
  }
  const [whole = '0', fraction = ''] = value.split('.')
  const normalizedWhole = whole === '' ? '0' : whole
  const normalizedFraction = fraction.padEnd(18, '0')
  return Option.some(
    BigInt(normalizedWhole) * WEI_PER_ETH + BigInt(normalizedFraction),
  )
}

const DMY_DEADLINE_PATTERN =
  /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[\sT]+(\d{1,2}):(\d{2}))?$/

const ISO_DEADLINE_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})(?::(\d{2}))?$/

const buildLocalUnixSeconds = (
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second = 0,
): Option.Option<bigint> => {
  const date = new Date(year, month - 1, day, hour, minute, second, 0)
  if (
    Number.isNaN(date.getTime()) ||
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day ||
    date.getHours() !== hour ||
    date.getMinutes() !== minute ||
    date.getSeconds() !== second
  ) {
    return Option.none()
  }
  return Option.some(BigInt(Math.floor(date.getTime() / 1000)))
}

/**
 * Converts a `DD/MM/YYYY HH:mm` (or `D/M/YYYY`, or ISO `YYYY-MM-DDTHH:mm`) local deadline into Unix seconds.
 * @param value Local calendar value entered by the user.
 */
export const parseDeadline = (value: string): Option.Option<bigint> => {
  const trimmed = value.trim()
  const dmyMatch = DMY_DEADLINE_PATTERN.exec(trimmed)
  if (dmyMatch !== null) {
    const day = Number(dmyMatch[1])
    const month = Number(dmyMatch[2])
    const year = Number(dmyMatch[3])
    const hour = dmyMatch[4] === undefined ? 0 : Number(dmyMatch[4])
    const minute = dmyMatch[5] === undefined ? 0 : Number(dmyMatch[5])
    return buildLocalUnixSeconds(year, month, day, hour, minute)
  }

  const isoMatch = ISO_DEADLINE_PATTERN.exec(trimmed)
  if (isoMatch !== null) {
    return buildLocalUnixSeconds(
      Number(isoMatch[1]),
      Number(isoMatch[2]),
      Number(isoMatch[3]),
      Number(isoMatch[4]),
      Number(isoMatch[5]),
      isoMatch[6] === undefined ? 0 : Number(isoMatch[6]),
    )
  }

  return Option.none()
}

/**
 * Converts a positive day or minute count into challenge-window seconds.
 * @param value User-entered duration count.
 * @param unit Unit for the duration count (`'days'` or `'minutes'`).
 */
export const parseChallengeWindow = (
  value: string,
  unit: 'days' | 'minutes',
): Option.Option<bigint> => {
  if (!/^\d+$/.test(value.trim())) {
    return Option.none()
  }
  const multiplier = unit === 'minutes' ? 60n : SECONDS_PER_DAY
  const seconds = BigInt(value.trim()) * multiplier
  return seconds > 0n && seconds <= UINT32_MAX
    ? Option.some(seconds)
    : Option.none()
}

/**
 * Converts a positive day count into challenge-window seconds.
 * @param value User-entered day count.
 */
export const parseChallengeWindowDays = (
  value: string,
): Option.Option<bigint> => parseChallengeWindow(value, 'days')

/**
 * Parses comma- or newline-separated milestone ETH amounts.
 * @param value User-entered milestone list.
 */
export const parseMilestoneAmounts = (
  value: string,
): Option.Option<ReadonlyArray<bigint>> => {
  const amounts = value
    .split(/[,\n]/)
    .map(amount => amount.trim())
    .filter(amount => amount !== '')
    .map(parseEth)
  if (!EffectArray.isArrayNonEmpty(amounts) || amounts.length > 255) {
    return Option.none()
  }
  return Option.all(amounts)
}

/**
 * Validates a complete creation form against chain time and contract limits.
 * @param form Root-owned form values.
 * @param info Factory deposit and latest chain timestamp.
 */
export const validateCreateForm = (
  form: CreateForm,
  info: FactoryInfo,
): CreateCampaignValidation => {
  const title = form.title.trim()
  if (title.length < 3 || title.length > 80) {
    return CreateCampaignValidation.Invalid({
      error: {
        field: 'title',
        message: 'Enter a title from 3 to 80 characters.',
      },
    })
  }

  const maybeGoal = parseEth(form.goalEth)
  if (
    Option.isNone(maybeGoal) ||
    maybeGoal.value === 0n ||
    maybeGoal.value > UINT96_MAX
  ) {
    return CreateCampaignValidation.Invalid({
      error: {
        field: 'goal',
        message: 'Enter a goal above zero that fits in 79,228,162,514 ETH.',
      },
    })
  }

  const maybeDeadline = parseDeadline(form.deadline)
  if (
    Option.isNone(maybeDeadline) ||
    maybeDeadline.value <= info.chainTimestamp ||
    maybeDeadline.value > UINT64_MAX
  ) {
    return CreateCampaignValidation.Invalid({
      error: {
        field: 'deadline',
        message: 'Choose a deadline after the current chain time.',
      },
    })
  }

  const maybeChallengeWindow = parseChallengeWindow(
    form.challengeWindowDays,
    form.challengeWindowUnit,
  )
  if (Option.isNone(maybeChallengeWindow)) {
    return CreateCampaignValidation.Invalid({
      error: {
        field: 'challengeWindow',
        message:
          form.challengeWindowUnit === 'minutes'
            ? 'Enter a challenge window from 1 to 71,582,788 minutes.'
            : 'Enter a challenge window from 1 to 49,710 days.',
      },
    })
  }

  const maybeAmounts = parseMilestoneAmounts(form.milestoneAmountsEth)
  if (Option.isNone(maybeAmounts)) {
    return CreateCampaignValidation.Invalid({
      error: {
        field: 'milestones',
        message: 'Enter 1 to 255 milestone amounts separated by commas.',
      },
    })
  }
  if (
    maybeAmounts.value.some(amount => amount === 0n || amount > UINT96_MAX) ||
    maybeAmounts.value.reduce((sum, amount) => sum + amount, 0n) !==
      maybeGoal.value
  ) {
    return CreateCampaignValidation.Invalid({
      error: {
        field: 'milestones',
        message:
          'Milestone amounts must be positive and sum exactly to the goal.',
      },
    })
  }

  return CreateCampaignValidation.Valid({
    intent: TransactionIntent.CreateCampaign({
      title,
      goal: maybeGoal.value,
      deadline: maybeDeadline.value,
      challengeWindow: maybeChallengeWindow.value,
      milestoneAmounts: maybeAmounts.value,
    }),
  })
}

/**
 * Validates a contribution against the remaining funding capacity.
 * @param input User-entered ETH amount.
 * @param detail Selected campaign detail.
 */
export const parseContributionAmount = (
  input: string,
  detail: CampaignDetail,
): Option.Option<bigint> => {
  const maybeAmount = parseEth(input)
  const remaining = detail.summary.goal - detail.totalRaised
  return Option.isSome(maybeAmount) &&
    maybeAmount.value > 0n &&
    maybeAmount.value <= remaining
    ? maybeAmount
    : Option.none()
}

/**
 * Parses and brands a user-entered evidence hash.
 * @param input User-entered 0x-prefixed 32-byte hash.
 */
export const parseEvidenceHash = (
  input: string,
): Option.Option<DeliveryEvidenceHash> => decodeEvidenceHash(input.trim())

/**
 * Returns one milestone's evidence draft, or an empty draft when none exists.
 * @param model Root application Model.
 * @param milestoneId Milestone that owns the draft.
 */
export const evidenceDraftFor = (
  model: Model,
  milestoneId: number,
): EvidenceDraft =>
  Option.match(
    EffectArray.findFirst(
      model.evidenceDrafts,
      draft => draft.milestoneId === milestoneId,
    ),
    {
      onNone: () =>
        EvidenceDraft.make({
          milestoneId,
          value: '',
          maybeError: Option.none(),
        }),
      onSome: draft => draft,
    },
  )

/**
 * Converts a stored uint8 campaign status into its domain variant.
 * @param value Contract status value.
 */
export const campaignStatusFromNumber = (
  value: number,
): Option.Option<CampaignStatus> => {
  if (value === 0) {
    return Option.some(CampaignStatus.Funding())
  }
  if (value === 1) {
    return Option.some(CampaignStatus.Failed())
  }
  if (value === 2) {
    return Option.some(CampaignStatus.Active())
  }
  if (value === 3) {
    return Option.some(CampaignStatus.Canceled())
  }
  if (value === 4) {
    return Option.some(CampaignStatus.Completed())
  }
  return Option.none()
}

/**
 * Converts a stored uint8 milestone status into its domain variant.
 * @param value Contract milestone status value.
 */
export const milestoneStatusFromNumber = (
  value: number,
): Option.Option<MilestoneStatus> => {
  if (value === 0) {
    return Option.some(MilestoneStatus.Pending())
  }
  if (value === 1) {
    return Option.some(MilestoneStatus.ChallengeWindow())
  }
  if (value === 2) {
    return Option.some(MilestoneStatus.Vetoed())
  }
  if (value === 3) {
    return Option.some(MilestoneStatus.Released())
  }
  return Option.none()
}

/**
 * Derives the lazy deadline transition from the latest chain timestamp.
 * @param detail Campaign detail read at one chain block.
 */
export const effectiveCampaignStatus = (
  snapshot: CampaignListing,
): CampaignStatus =>
  CampaignStatus.match(snapshot.storedStatus, {
    Funding: () =>
      snapshot.chainTimestamp >= snapshot.summary.deadline
        ? snapshot.totalRaised >= snapshot.summary.goal
          ? CampaignStatus.Active()
          : CampaignStatus.Failed()
        : CampaignStatus.Funding(),
    Failed: () => CampaignStatus.Failed(),
    Active: () => CampaignStatus.Active(),
    Canceled: () => CampaignStatus.Canceled(),
    Completed: () => CampaignStatus.Completed(),
  })

/**
 * Reports whether a donor can object to one milestone in the current chain state.
 * @param detail Campaign detail read at one chain block.
 * @param milestone Milestone evaluated for the donor action.
 */
export const canObject = (
  detail: CampaignDetail,
  milestone: Milestone,
): boolean =>
  effectiveCampaignStatus(detail)._tag === 'Active' &&
  detail.donorContribution > 0n &&
  milestone.status._tag === 'ChallengeWindow' &&
  !milestone.donorObjected &&
  detail.chainTimestamp < milestone.windowEndsAt

/**
 * Reports whether anyone can release one milestone in the current chain state.
 * @param detail Campaign detail read at one chain block.
 * @param milestone Milestone evaluated for release.
 */
export const canRelease = (
  detail: CampaignDetail,
  milestone: Milestone,
): boolean =>
  effectiveCampaignStatus(detail)._tag === 'Active' &&
  milestone.status._tag === 'ChallengeWindow' &&
  detail.chainTimestamp >= milestone.windowEndsAt

/**
 * Compares Ethereum addresses without depending on letter casing.
 * @param left First address.
 * @param right Second address.
 */
export const sameAddress = (
  left: CampaignAddress,
  right: CampaignAddress,
): boolean => left.toLowerCase() === right.toLowerCase()

/**
 * Reports whether the active transaction blocks another write.
 * @param transaction Current transaction feedback state.
 */
export const isWriteLocked = (transaction: TransactionState): boolean =>
  TransactionState.match(transaction, {
    Idle: () => false,
    Signing: () => true,
    Pending: () => true,
    ReceiptUnknown: () => true,
    Confirmed: () => false,
    Reverted: () => false,
    WalletRejected: () => false,
    Failed: () => false,
  })

/**
 * Builds wallet state from a parsed snapshot and the configured chain.
 * @param maybeSnapshot Account snapshot, or absence when disconnected.
 * @param expectedChainId Configured chain ID.
 */
export const walletStateFromSnapshot = (
  maybeSnapshot: Option.Option<WalletSnapshot>,
  expectedChainId: number,
): WalletState =>
  Option.match(maybeSnapshot, {
    onNone: () => WalletState.Disconnected(),
    onSome: snapshot =>
      snapshot.chainId === expectedChainId
        ? WalletState.Connected({
            account: snapshot.account,
            chainId: snapshot.chainId,
          })
        : WalletState.WrongNetwork({
            account: snapshot.account,
            chainId: snapshot.chainId,
            expectedChainId,
          }),
  })

/**
 * Reports whether the wallet is connected to the configured network.
 * @param wallet Current wallet state.
 */
export const walletCanWrite = (wallet: WalletState): boolean =>
  WalletState.match(wallet, {
    Disconnected: () => false,
    Connecting: () => false,
    Connected: () => true,
    WrongNetwork: () => false,
    Failed: () => false,
  })

/**
 * Returns the connected account without exposing wallet state branching.
 * @param model Root application Model.
 */
export const walletAccount = (model: Model): Option.Option<CampaignAddress> =>
  WalletState.match(model.wallet, {
    Disconnected: () => Option.none(),
    Connecting: () => Option.none(),
    Connected: ({ account }) => Option.some(account),
    WrongNetwork: ({ account }) => Option.some(account),
    Failed: () => Option.none(),
  })

/**
 * Formats wei as a plain decimal ETH string.
 * @param value Wei amount.
 */
export const formatEth = (value: bigint): string => {
  const whole = value / WEI_PER_ETH
  const fraction = (value % WEI_PER_ETH)
    .toString()
    .padStart(18, '0')
    .replace(/0+$/, '')
  return fraction === '' ? whole.toString() : `${whole}.${fraction}`
}

/**
 * Formats a Unix timestamp in `DD/MM/YYYY HH:mm` (24-hour local time) for display.
 * @param value Unix seconds.
 */
export const formatTimestamp = (value: bigint): string => {
  const date = new Date(Number(value) * 1000)
  const pad2 = (part: number): string => String(part).padStart(2, '0')
  return `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)}/${date.getFullYear()} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

const durationUnits: ReadonlyArray<readonly [bigint, string, string]> = [
  [SECONDS_PER_DAY, ' day', ' days'],
  [3_600n, ' h', ' h'],
  [60n, ' min', ' min'],
  [1n, ' s', ' s'],
]

/**
 * Formats a second count with its two largest non-zero units, such as `1 day 15 h`.
 * @param seconds Non-negative duration in seconds.
 */
export const formatDuration = (seconds: bigint): string => {
  const parts = EffectArray.getSomes(
    EffectArray.map(durationUnits, ([size, one, many]) => {
      const count =
        size === SECONDS_PER_DAY
          ? seconds / size
          : (seconds / size) % unitCeiling(size)
      return count > 0n
        ? Option.some(`${count}${count === 1n ? one : many}`)
        : Option.none()
    }),
  )
  return EffectArray.match(parts, {
    onEmpty: () => '0 s',
    onNonEmpty: nonEmpty => nonEmpty.slice(0, 2).join(' '),
  })
}

const unitCeiling = (size: bigint): bigint => (size === 3_600n ? 24n : 60n)

/**
 * Describes a timestamp relative to chain time, such as `in 2 days` or `3 h ago`.
 * @param target Timestamp to describe.
 * @param chainTimestamp Latest block timestamp. Never `Date.now()`.
 */
export const relativeToChain = (
  target: bigint,
  chainTimestamp: bigint,
): string => {
  if (target === chainTimestamp) {
    return 'now'
  }
  return target > chainTimestamp
    ? `in ${formatDuration(target - chainTimestamp)}`
    : `${formatDuration(chainTimestamp - target)} ago`
}

/**
 * Returns funding progress as a whole percentage between 0 and 100.
 * @param raised Total wei raised.
 * @param goal Campaign goal in wei.
 */
export const fundingPercent = (raised: bigint, goal: bigint): number =>
  goal === 0n ? 0 : Number(raised >= goal ? 100n : (raised * 100n) / goal)

/** Live summary of milestone amounts typed into the creation form. */
export interface MilestoneTally {
  readonly amounts: ReadonlyArray<bigint>
  readonly invalidEntries: number
  readonly total: bigint
  readonly maybeGoal: Option.Option<bigint>
}

/**
 * Tallies the milestone amounts in the creation form while the user types.
 * @param form Root-owned creation form values.
 */
export const milestoneTally = (form: CreateForm): MilestoneTally => {
  const entries = EffectArray.filter(
    EffectArray.map(form.milestoneAmountsEth.split(/[,\n]/), entry =>
      entry.trim(),
    ),
    entry => entry !== '',
  )
  const amounts = EffectArray.getSomes(EffectArray.map(entries, parseEth))
  return {
    amounts,
    invalidEntries: entries.length - amounts.length,
    total: EffectArray.reduce(amounts, 0n, (sum, amount) => sum + amount),
    maybeGoal: Option.filter(parseEth(form.goalEth), goal => goal > 0n),
  }
}

/**
 * Shortens an address for compact display.
 * @param value Full Ethereum address.
 */
export const shortAddress = (value: CampaignAddress): string =>
  `${value.slice(0, 6)}…${value.slice(-4)}`

/**
 * Creates a stable form error for an invalid contribution.
 * @param detail Selected campaign detail.
 */
export const contributionError = (detail: CampaignDetail): FormError => ({
  field: 'contribution',
  message: `Enter an amount above zero and no more than ${formatEth(
    detail.summary.goal - detail.totalRaised,
  )} ETH.`,
})

/**
 * Formats wei as a compact decimal ETH string up to 4 fractional digits.
 * Preserves non-zero sub-0.0001 values as `<0.0001`.
 * @param value Wei amount.
 */
export const formatEthCompact = (value: bigint): string => {
  if (value === 0n) {
    return '0'
  }
  const whole = value / WEI_PER_ETH
  const fraction4 = (value % WEI_PER_ETH)
    .toString()
    .padStart(18, '0')
    .slice(0, 4)
    .replace(/0+$/, '')
  if (fraction4 === '') {
    return whole === 0n ? '<0.0001' : whole.toString()
  }
  return `${whole}.${fraction4}`
}

/**
 * Computes objection quorum progress as a whole percentage between 0 and 100.
 * @param objectionWeight Accumulated objection ETH in wei.
 * @param quorum Majority veto threshold in wei.
 */
export const quorumPercent = (
  objectionWeight: bigint,
  quorum: bigint,
): number =>
  quorum <= 0n || objectionWeight <= 0n
    ? 0
    : Number(
        objectionWeight >= quorum ? 100n : (objectionWeight * 100n) / quorum,
      )

/**
 * Formats a chain-relative deadline (`chainTimestamp + offsetDays`) in `DD/MM/YYYY HH:mm` for the deadline input.
 * @param chainTimestamp Latest chain block timestamp in seconds.
 * @param offsetDays Whole days after chain time.
 */
export const formatDeadlineInput = (
  chainTimestamp: bigint,
  offsetDays: number,
): string =>
  formatTimestamp(chainTimestamp + BigInt(offsetDays) * SECONDS_PER_DAY)

/** Display segment inside the creation-form milestone tally bar. */
export interface TallySegment {
  readonly id: string
  readonly amount: bigint
  readonly groupedCount: number
}

/** Capped tally segments so 255-milestone campaigns never overflow narrow containers. */
export interface CappedTally {
  readonly visible: ReadonlyArray<TallySegment>
  readonly totalCount: number
}

/**
 * Caps rendered tally segments at `maxSegments` by folding overflow into a tail bucket.
 * @param amounts Validated milestone amounts.
 * @param maxSegments Maximum rendered DOM segments before grouping.
 */
export const cappedTallySegments = (
  amounts: ReadonlyArray<bigint>,
  maxSegments = 24,
): CappedTally => {
  if (amounts.length <= maxSegments) {
    return {
      visible: EffectArray.map(amounts, (amount, index) => ({
        id: String(index),
        amount,
        groupedCount: 1,
      })),
      totalCount: amounts.length,
    }
  }
  const headCount = Math.max(1, maxSegments - 1)
  const head = EffectArray.map(
    amounts.slice(0, headCount),
    (amount, index) => ({
      id: String(index),
      amount,
      groupedCount: 1,
    }),
  )
  const tail = amounts.slice(headCount)
  const tailAmount = EffectArray.reduce(tail, 0n, (sum, value) => sum + value)
  return {
    visible: EffectArray.append(head, {
      id: `group-${headCount}`,
      amount: tailAmount,
      groupedCount: tail.length,
    }),
    totalCount: amounts.length,
  }
}

/**
 * Returns the plaintext evidence note draft for one milestone.
 * @param model Root application Model.
 * @param milestoneId Milestone index.
 */
export const evidenceNoteFor = (model: Model, milestoneId: number): string =>
  Option.match(
    EffectArray.findFirst(
      model.evidenceNoteDrafts,
      draft => draft.milestoneId === milestoneId,
    ),
    {
      onNone: () => '',
      onSome: draft => draft.note,
    },
  )

/** Ordered Campaign.sol lifecycle proof walkthrough steps. */
export const proofStepOrder: ReadonlyArray<ProofStepId> = [
  'contribute',
  'sync',
  'deliver',
  'object',
  'release',
  'payout',
]

/**
 * Chooses the most relevant Campaign.sol proof step for a campaign's live state.
 * @param detail Loaded campaign detail.
 */
export const proofStepForDetail = (detail: CampaignDetail): ProofStepId => {
  if (
    detail.storedStatus._tag === 'Funding' &&
    detail.chainTimestamp >= detail.summary.deadline
  ) {
    return 'sync'
  }
  const status = effectiveCampaignStatus(detail)
  return CampaignStatus.match<ProofStepId>(status, {
    Funding: () => 'contribute',
    Failed: () => 'payout',
    Canceled: () => 'payout',
    Completed: () => 'payout',
    Active: () => {
      const openChallenge = detail.milestones.some(
        milestone =>
          milestone.status._tag === 'ChallengeWindow' &&
          detail.chainTimestamp < milestone.windowEndsAt,
      )
      if (openChallenge) {
        return 'object'
      }
      const readyToRelease = detail.milestones.some(
        milestone =>
          milestone.status._tag === 'ChallengeWindow' &&
          detail.chainTimestamp >= milestone.windowEndsAt,
      )
      if (readyToRelease) {
        return 'release'
      }
      return detail.milestones.some(
        milestone => milestone.status._tag === 'Pending',
      )
        ? 'deliver'
        : 'payout'
    },
  })
}

/**
 * Advances or rewinds the Campaign.sol proof step within bounds.
 * @param current Current proof step.
 * @param delta Step offset (`-1` or `+1`).
 */
export const stepProofId = (
  current: ProofStepId,
  delta: number,
): ProofStepId => {
  const index = proofStepOrder.indexOf(current)
  const clamped = Math.max(
    0,
    Math.min(proofStepOrder.length - 1, (index === -1 ? 0 : index) + delta),
  )
  return proofStepOrder[clamped] ?? 'contribute'
}

/** Projected impact of the connected donor objecting to a milestone. */
export interface VetoImpactPreview {
  readonly donorWeight: bigint
  readonly currentPercent: number
  readonly projectedPercent: number
  readonly triggersVeto: boolean
}

/**
 * Computes how much the connected donor's objection would shift a milestone's veto weight.
 */
export const vetoImpactPreview = (
  detail: CampaignDetail,
  milestone: Milestone,
): Option.Option<VetoImpactPreview> => {
  if (
    detail.donorContribution <= 0n ||
    milestone.donorObjected ||
    detail.totalRaised <= 0n ||
    milestone.quorum <= 0n
  ) {
    return Option.none()
  }
  const currentPercent = Math.min(
    100,
    Number((milestone.objectionWeight * 100n) / detail.totalRaised),
  )
  const projectedWeight = milestone.objectionWeight + detail.donorContribution
  const projectedPercent = Math.min(
    100,
    Number((projectedWeight * 100n) / detail.totalRaised),
  )
  return Option.some({
    donorWeight: detail.donorContribution,
    currentPercent,
    projectedPercent,
    triggersVeto: projectedWeight >= milestone.quorum,
  })
}

/**
 * Computes elapsed percentage (`0..100`) of a milestone's challenge window at `nowTimestamp`.
 */
export const challengeWindowElapsedPercent = (
  milestone: Milestone,
  nowTimestamp: bigint,
): number => {
  if (
    milestone.status._tag !== 'ChallengeWindow' ||
    milestone.windowEndsAt <= milestone.deliveredAt
  ) {
    return 0
  }
  if (nowTimestamp <= milestone.deliveredAt) {
    return 0
  }
  if (nowTimestamp >= milestone.windowEndsAt) {
    return 100
  }
  const duration = milestone.windowEndsAt - milestone.deliveredAt
  const elapsed = nowTimestamp - milestone.deliveredAt
  return Math.min(100, Math.max(0, Number((elapsed * 100n) / duration)))
}

/** Vault balance split rendered by the campaign hero split bar. */
export interface VaultSplit {
  readonly totalEthWei: bigint
  readonly inEscrowWei: bigint
  readonly creatorCreditWei: bigint
  readonly refundableWei: bigint
  readonly lockedDepositWei: bigint
  readonly inEscrowPercent: number
  readonly creatorCreditPercent: number
  readonly refundablePercent: number
  readonly lockedDepositPercent: number
}

/**
 * Splits total contract balance into Escrow, Creator Credit, Refundable, and Locked Deposit shares.
 */
export const vaultSplit = (detail: CampaignDetail): VaultSplit => {
  const status = effectiveCampaignStatus(detail)._tag
  const isRefundable = status === 'Failed' || status === 'Canceled'
  // Creator credit is stored after release but withdraw() is blocked unless Completed;
  // in Failed/Canceled it is frozen and the same raised funds are refundable to donors.
  const creatorCreditWei = isRefundable ? 0n : detail.creatorWithdrawableAmount
  const refundableWei = isRefundable ? detail.totalRaised : 0n
  const inEscrowWei = isRefundable
    ? 0n
    : detail.totalRaised > creatorCreditWei
      ? detail.totalRaised - creatorCreditWei
      : 0n
  const lockedDepositWei = detail.lockedDeposit
  const totalEthWei =
    inEscrowWei + creatorCreditWei + refundableWei + lockedDepositWei
  const pct = (part: bigint): number =>
    totalEthWei <= 0n || part <= 0n
      ? 0
      : Math.max(2, Math.min(100, Number((part * 100n) / totalEthWei)))
  return {
    totalEthWei,
    inEscrowWei,
    creatorCreditWei,
    refundableWei,
    lockedDepositWei,
    inEscrowPercent: pct(inEscrowWei),
    creatorCreditPercent: pct(creatorCreditWei),
    refundablePercent: pct(refundableWei),
    lockedDepositPercent: pct(lockedDepositWei),
  }
}
