import { Array as EffectArray, Option, Schema } from 'effect'

import {
  Address,
  type CampaignDetail,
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

/**
 * Converts a datetime-local value into Unix seconds.
 * @param value Local calendar value entered by the user.
 */
export const parseDeadline = (value: string): Option.Option<bigint> => {
  const milliseconds = Date.parse(value)
  if (Number.isNaN(milliseconds)) {
    return Option.none()
  }
  return Option.some(BigInt(Math.floor(milliseconds / 1000)))
}

/**
 * Converts a positive day count into challenge-window seconds.
 * @param value User-entered day count.
 */
export const parseChallengeWindowDays = (
  value: string,
): Option.Option<bigint> => {
  if (!/^\d+$/.test(value.trim())) {
    return Option.none()
  }
  const seconds = BigInt(value.trim()) * SECONDS_PER_DAY
  return seconds > 0n && seconds <= UINT32_MAX
    ? Option.some(seconds)
    : Option.none()
}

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

  const maybeChallengeWindow = parseChallengeWindowDays(
    form.challengeWindowDays,
  )
  if (Option.isNone(maybeChallengeWindow)) {
    return CreateCampaignValidation.Invalid({
      error: {
        field: 'challengeWindow',
        message: 'Enter a challenge window from 1 to 49,710 days.',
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
  detail: CampaignDetail,
): CampaignStatus =>
  CampaignStatus.match(detail.storedStatus, {
    Funding: () =>
      detail.chainTimestamp >= detail.summary.deadline
        ? detail.totalRaised >= detail.summary.goal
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
 * Formats a Unix timestamp for display only.
 * @param value Unix seconds.
 */
export const formatTimestamp = (value: bigint): string =>
  new Date(Number(value) * 1000).toLocaleString()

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
