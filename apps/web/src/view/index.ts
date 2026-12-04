import { Array as EffectArray, Option } from 'effect'
import type { Html, HtmlBuilder } from 'foldkit/html'

import { contractProofDrawerView } from '../craft/contract-proof'
import { escrowStageView } from '../craft/escrow-stage'
import { keycapView } from '../craft/tactile'
import {
  canObject,
  canRelease,
  cappedTallySegments,
  challengeWindowElapsedPercent,
  effectiveCampaignStatus,
  evidenceDraftFor,
  evidenceNoteFor,
  formatDuration,
  formatEth,
  formatEthCompact,
  formatTimestamp,
  fundingPercent,
  isWriteLocked,
  milestoneTally,
  relativeToChain,
  sameAddress,
  shortAddress,
  vaultSplit,
  vetoImpactPreview,
  walletAccount,
  walletCanWrite,
} from '../domain'
import { Message } from '../message'
import {
  type CampaignDetail,
  CampaignDetailState,
  CampaignListState,
  type CampaignListing,
  CampaignStatus,
  FactoryInfoState,
  Milestone,
  MilestoneStatus,
  type Model,
  WalletState,
} from '../model'
import {
  actionButton,
  copyableCode,
  cornerBrackets,
  errorText,
  holdActionButton,
  quorumMeterView,
  shortHash,
} from './shared'
import { wrongNetworkBanner } from './shell'

const DEADLINE_PRESET_DAYS: ReadonlyArray<number> = [1, 7, 14, 30]

type CampaignStatusValue = typeof CampaignStatus.Type
type MilestoneStatusValue = typeof MilestoneStatus.Type
type MilestoneValue = typeof Milestone.Type

const campaignStatusCopy = (
  status: CampaignStatusValue,
): { readonly label: string; readonly className: string } =>
  CampaignStatus.match(status, {
    Funding: () => ({ label: 'Funding', className: 'status-funding' }),
    Failed: () => ({ label: 'Failed', className: 'status-failed' }),
    Active: () => ({ label: 'Active', className: 'status-active' }),
    Canceled: () => ({ label: 'Canceled', className: 'status-canceled' }),
    Completed: () => ({ label: 'Completed', className: 'status-completed' }),
  })

const milestoneStatusCopy = (
  status: MilestoneStatusValue,
): {
  readonly label: string
  readonly className: string
  readonly nodeClass: string
} =>
  MilestoneStatus.match(status, {
    Pending: () => ({
      label: 'Pending',
      className: 'status-pending',
      nodeClass: 'milestone-pending',
    }),
    ChallengeWindow: () => ({
      label: 'Challenge window',
      className: 'status-window',
      nodeClass: 'milestone-window',
    }),
    Vetoed: () => ({
      label: 'Vetoed',
      className: 'status-vetoed',
      nodeClass: 'milestone-vetoed',
    }),
    Released: () => ({
      label: 'Released',
      className: 'status-released',
      nodeClass: 'milestone-released',
    }),
  })

const progressBar = (
  raised: bigint,
  goal: bigint,
  h: HtmlBuilder<Message>,
  extraClass = '',
): Html => {
  const percent = fundingPercent(raised, goal)
  return h.div(
    [
      h.Class(`funding-progress ${extraClass}`.trim()),
      h.Role('progressbar'),
      h.AriaLabel('Funding progress'),
      h.AriaValuemin(0),
      h.AriaValuemax(100),
      h.AriaValuenow(percent),
    ],
    [
      h.div([
        h.Class('funding-progress-fill'),
        h.Style({ transform: `scaleX(${percent / 100})` }),
      ]),
    ],
  )
}

const campaignRow = (
  model: Model,
  listing: CampaignListing,
  index: number,
  isFocused: boolean,
  h: HtmlBuilder<Message>,
): Html => {
  const { summary } = listing
  const status = campaignStatusCopy(effectiveCampaignStatus(listing))
  const deadlinePassed = listing.chainTimestamp >= summary.deadline
  const deadlineCopy = deadlinePassed
    ? `Closed ${relativeToChain(summary.deadline, listing.chainTimestamp)}`
    : `${formatDuration(summary.deadline - listing.chainTimestamp)} left`

  return h.keyed('li')(
    summary.address,
    [h.Class(isFocused ? 'ledger-row is-focused' : 'ledger-row')],
    [
      h.span([h.Class('row-index')], [String(index + 1).padStart(2, '0')]),
      h.div(
        [h.Class('row-title')],
        [
          h.div(
            [h.Class('row-title-head')],
            [
              h.button(
                [
                  h.Class('campaign-open'),
                  h.Title(summary.title),
                  h.OnClick(
                    Message.SelectedCampaign({ address: summary.address }),
                  ),
                  h.AriaLabel(`Open campaign ${summary.title}`),
                ],
                [summary.title],
              ),
              h.span(
                [h.Class(`status-badge ${status.className}`)],
                [status.label],
              ),
            ],
          ),
          h.div(
            [h.Class('row-address')],
            [
              copyableCode(
                `row-addr-${summary.address}`,
                summary.address,
                shortAddress(summary.address),
                'campaign address',
                model,
                h,
              ),
            ],
          ),
        ],
      ),
      h.div(
        [h.Class('row-progress')],
        [
          progressBar(listing.totalRaised, summary.goal, h, 'row-progress-bar'),
          h.div(
            [h.Class('row-progress-meta')],
            [
              h.span(
                [
                  h.Title(
                    `${formatEth(listing.totalRaised)} / ${formatEth(summary.goal)} ETH`,
                  ),
                ],
                [
                  h.strong([], [formatEthCompact(listing.totalRaised)]),
                  ` / ${formatEthCompact(summary.goal)} ETH`,
                ],
              ),
              h.span([h.Class('row-deadline-meta')], [deadlineCopy]),
            ],
          ),
        ],
      ),
      h.span([h.Class('row-arrow'), h.AriaHidden(true)], ['→']),
    ],
  )
}

const campaignListView = (model: Model, h: HtmlBuilder<Message>): Html =>
  CampaignListState.match(model.campaigns, {
    Idle: () =>
      h.div(
        [h.Class('empty-state')],
        [h.p([], ['No campaigns have been loaded yet.'])],
      ),
    Loading: () =>
      h.div(
        [h.Class('loading-state'), h.Role('status')],
        [h.p([], ['Reading CampaignCreated events from the configured RPC…'])],
      ),
    Failed: ({ error }) =>
      h.div(
        [h.Class('error-state'), h.Role('alert')],
        [
          h.p([], [error.message]),
          actionButton(
            'Retry campaign read',
            Message.ClickedRefreshCampaigns(),
            false,
            h,
          ),
        ],
      ),
    Ready: ({ campaigns }) =>
      EffectArray.match(campaigns, {
        onEmpty: () =>
          h.div(
            [h.Class('empty-state')],
            [
              h.h3([], ['The ledger is empty.']),
              h.p(
                [],
                [
                  'Create the first campaign, or check the factory address and deployment block.',
                ],
              ),
            ],
          ),
        onNonEmpty: rows =>
          h.ol(
            [h.Class('ledger-list')],
            rows.map((listing, index) =>
              campaignRow(
                model,
                listing,
                index,
                Option.match(model.maybeFocusedCampaignIndex, {
                  onNone: () => false,
                  onSome: focusedIndex => index === focusedIndex,
                }),
                h,
              ),
            ),
          ),
      }),
  })

const createField = (
  id: string,
  label: string,
  input: Html,
  error: string,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class('form-field')],
    [
      h.label([h.For(id)], [label]),
      input,
      error === ''
        ? h.empty
        : h.p([h.Id(`${id}-error`), h.Class('field-error')], [error]),
    ],
  )

const segmentWeight = (value: bigint, denominator: bigint): string => {
  if (denominator <= 0n || value <= 0n) {
    return '0'
  }
  const scaled = Number((value * 1000n) / denominator)
  return String(Math.max(1, scaled))
}

const milestoneTallyView = (model: Model, h: HtmlBuilder<Message>): Html => {
  const form = model.createForm
  const tally = milestoneTally(form)
  const hasInput =
    form.milestoneAmountsEth.trim() !== '' || Option.isSome(tally.maybeGoal)

  if (!hasInput) {
    return h.empty
  }

  const countLabel = `${tally.amounts.length} ${tally.amounts.length === 1 ? 'milestone' : 'milestones'}`
  const denominator = Option.match(tally.maybeGoal, {
    onNone: () => tally.total,
    onSome: goal => (tally.total > goal ? tally.total : goal),
  })

  const stateClass = Option.match(tally.maybeGoal, {
    onNone: () => (tally.invalidEntries > 0 ? 'tally-over' : 'tally-neutral'),
    onSome: goal => {
      if (tally.invalidEntries > 0 || tally.total > goal) {
        return 'tally-over'
      }
      if (
        tally.total === goal &&
        EffectArray.isReadonlyArrayNonEmpty(tally.amounts)
      ) {
        return 'tally-ok'
      }
      return 'tally-short'
    },
  })

  const captionText =
    tally.invalidEntries > 0
      ? `${tally.invalidEntries} invalid ${tally.invalidEntries === 1 ? 'entry' : 'entries'} · enter decimal ETH amounts`
      : Option.match(tally.maybeGoal, {
          onNone: () =>
            EffectArray.isReadonlyArrayNonEmpty(tally.amounts)
              ? `${countLabel} · ${formatEth(tally.total)} ETH total`
              : 'Enter milestone amounts separated by commas.',
          onSome: goal => {
            if (
              tally.total === goal &&
              EffectArray.isReadonlyArrayNonEmpty(tally.amounts)
            ) {
              return `${countLabel} · ${formatEth(tally.total)} of ${formatEth(goal)} ETH ✓`
            }
            if (tally.total < goal) {
              return `${countLabel} · ${formatEth(tally.total)} of ${formatEth(goal)} ETH · ${formatEth(goal - tally.total)} ETH unassigned`
            }
            return `${countLabel} · ${formatEth(tally.total)} of ${formatEth(goal)} ETH · ${formatEth(tally.total - goal)} ETH over goal`
          },
        })

  const capped = cappedTallySegments(tally.amounts, 24)
  const segments = EffectArray.map(capped.visible, (segment, index) =>
    h.keyed('span')(segment.id, [
      h.Class(
        `tally-segment ${index % 2 === 0 ? 'tally-segment-a' : 'tally-segment-b'}`,
      ),
      h.Title(
        segment.groupedCount > 1
          ? `${segment.groupedCount} grouped milestones · ${formatEth(segment.amount)} ETH`
          : `${formatEth(segment.amount)} ETH`,
      ),
      h.Style({ flexGrow: segmentWeight(segment.amount, denominator) }),
    ]),
  )

  const gapSegment = Option.match(tally.maybeGoal, {
    onNone: () => h.empty,
    onSome: goal =>
      tally.total < goal
        ? h.span([
            h.Class('tally-gap'),
            h.Style({
              flexGrow: segmentWeight(goal - tally.total, denominator),
            }),
          ])
        : h.empty,
  })

  return h.div(
    [h.Class(`milestone-tally ${stateClass}`)],
    [
      h.div(
        [h.Class('tally-bar'), h.AriaHidden(true)],
        [...segments, gapSegment],
      ),
      h.p([h.Class('tally-caption')], [captionText]),
    ],
  )
}

const createCampaignForm = (model: Model, h: HtmlBuilder<Message>): Html => {
  const form = model.createForm
  const writeLocked = isWriteLocked(model.transaction)
  const createTransactionLocked =
    model.transaction._tag !== 'Idle' &&
    model.transaction.intent._tag === 'CreateCampaign' &&
    writeLocked
  const formLocked = createTransactionLocked
  const submitLocked = writeLocked
  const walletConnected = WalletState.match(model.wallet, {
    Disconnected: () => false,
    Connecting: () => false,
    Connected: () => true,
    WrongNetwork: () => false,
    Failed: () => false,
  })
  const titleError = errorText(form.maybeError, 'title')
  const goalError = errorText(form.maybeError, 'goal')
  const deadlineError = errorText(form.maybeError, 'deadline')
  const windowError = errorText(form.maybeError, 'challengeWindow')
  const milestonesError = errorText(form.maybeError, 'milestones')
  const formError = errorText(form.maybeError, 'form')

  return h.form(
    [h.Class('create-form'), h.OnSubmit(Message.SubmittedCreateCampaign())],
    [
      h.div(
        [h.Class('section-heading')],
        [
          h.h2([h.Id('create-campaign-title')], ['Open a campaign']),
          h.p(
            [h.Class('section-meta')],
            [
              'Set a goal, a deadline, and milestone amounts that sum to the goal.',
            ],
          ),
        ],
      ),
      formError === ''
        ? h.empty
        : h.p([h.Class('form-error'), h.Role('alert')], [formError]),
      createField(
        'create-title',
        'Title',
        h.input([
          h.Id('create-title'),
          h.Name('title'),
          h.Type('text'),
          h.Value(form.title),
          h.Disabled(formLocked),
          h.Required(true),
          h.Minlength(3),
          h.Maxlength(80),
          h.AriaInvalid(titleError !== ''),
          h.AriaDescribedBy(titleError === '' ? '' : 'create-title-error'),
          h.OnInput(value => Message.UpdatedCreateTitle({ value })),
        ]),
        titleError,
        h,
      ),
      createField(
        'create-goal',
        'Goal in ETH',
        h.input([
          h.Id('create-goal'),
          h.Name('goal'),
          h.Type('text'),
          h.InputMode('decimal'),
          h.Placeholder('10'),
          h.Value(form.goalEth),
          h.Disabled(formLocked),
          h.Required(true),
          h.AriaInvalid(goalError !== ''),
          h.AriaDescribedBy(goalError === '' ? '' : 'create-goal-error'),
          h.OnInput(value => Message.UpdatedCreateGoal({ value })),
        ]),
        goalError,
        h,
      ),
      createField(
        'create-deadline',
        'Deadline',
        h.input([
          h.Id('create-deadline'),
          h.Name('deadline'),
          h.Type('text'),
          h.Placeholder('DD/MM/YYYY HH:mm'),
          h.Autocomplete('off'),
          h.Value(form.deadline),
          h.Disabled(formLocked),
          h.Required(true),
          h.AriaInvalid(deadlineError !== ''),
          h.AriaDescribedBy(
            deadlineError === '' ? '' : 'create-deadline-error',
          ),
          h.OnInput(value => Message.UpdatedCreateDeadline({ value })),
        ]),
        deadlineError,
        h,
      ),
      FactoryInfoState.match(model.factoryInfo, {
        Loading: () => h.empty,
        Failed: () => h.empty,
        Ready: () =>
          h.div(
            [
              h.Class('deadline-presets'),
              h.Role('group'),
              h.AriaLabel('Chain-time deadline presets'),
            ],
            DEADLINE_PRESET_DAYS.map(days =>
              h.keyed('button')(
                String(days),
                [
                  h.Class('preset-chip'),
                  h.Type('button'),
                  h.Disabled(submitLocked),
                  h.OnClick(Message.AppliedDeadlinePreset({ days })),
                ],
                [`+${days}d`],
              ),
            ),
          ),
      }),
      createField(
        'create-window',
        form.challengeWindowUnit === 'minutes'
          ? 'Challenge window in minutes'
          : 'Challenge window in days',
        h.input([
          h.Id('create-window'),
          h.Name('challengeWindow'),
          h.Type('number'),
          h.Min('1'),
          h.Max(form.challengeWindowUnit === 'minutes' ? '71582788' : '49710'),
          h.Step('1'),
          h.Value(form.challengeWindowDays),
          h.Disabled(formLocked),
          h.Required(true),
          h.AriaInvalid(windowError !== ''),
          h.AriaDescribedBy(windowError === '' ? '' : 'create-window-error'),
          h.OnInput(value => Message.UpdatedCreateChallengeWindow({ value })),
        ]),
        windowError,
        h,
      ),
      h.div(
        [
          h.Class('preset-chip-row'),
          h.Role('group'),
          h.AriaLabel('Challenge window unit'),
        ],
        [
          h.button(
            [
              h.Class('preset-chip'),
              h.Type('button'),
              h.AriaPressed(String(form.challengeWindowUnit === 'days')),
              h.Disabled(formLocked),
              h.OnClick(Message.SelectedChallengeWindowUnit({ unit: 'days' })),
            ],
            ['Days'],
          ),
          h.button(
            [
              h.Class('preset-chip'),
              h.Type('button'),
              h.AriaPressed(String(form.challengeWindowUnit === 'minutes')),
              h.Disabled(formLocked),
              h.OnClick(
                Message.SelectedChallengeWindowUnit({ unit: 'minutes' }),
              ),
            ],
            ['Minutes'],
          ),
        ],
      ),
      createField(
        'create-milestones',
        'Milestone amounts in ETH',
        h.textarea([
          h.Id('create-milestones'),
          h.Name('milestones'),
          h.Rows(3),
          h.Placeholder('4, 3, 3'),
          h.Value(form.milestoneAmountsEth),
          h.Disabled(formLocked),
          h.Required(true),
          h.AriaInvalid(milestonesError !== ''),
          h.AriaDescribedBy(
            milestonesError === '' ? '' : 'create-milestones-error',
          ),
          h.OnInput(value => Message.UpdatedCreateMilestones({ value })),
        ]),
        milestonesError,
        h,
      ),
      milestoneTallyView(model, h),
      FactoryInfoState.match(model.factoryInfo, {
        Loading: () =>
          h.div(
            [h.Class('factory-telemetry is-loading'), h.Role('status')],
            [
              h.span([h.Class('telemetry-dot'), h.AriaHidden(true)]),
              h.span([], ['Reading the factory deposit and chain time…']),
            ],
          ),
        Failed: ({ error }) =>
          h.div(
            [h.Class('factory-telemetry is-failed'), h.Role('alert')],
            [
              h.div(
                [h.Class('telemetry-copy')],
                [
                  h.span([h.Class('telemetry-dot'), h.AriaHidden(true)]),
                  h.span([], [error.message]),
                ],
              ),
              h.button(
                [
                  h.Class('action-button button-quiet telemetry-retry'),
                  h.Type('button'),
                  h.Disabled(submitLocked),
                  h.AriaLabel('Retry factory read'),
                  h.OnClick(Message.ClickedRefreshCampaigns()),
                ],
                ['Retry'],
              ),
            ],
          ),
        Ready: ({ info }) =>
          h.div(
            [h.Class('factory-telemetry is-ready')],
            [
              h.span([h.Class('telemetry-dot'), h.AriaHidden(true)]),
              h.span(
                [],
                [
                  `Creation deposit: ${formatEth(info.creationDeposit)} ETH. It returns when all milestones release.`,
                ],
              ),
            ],
          ),
      }),
      walletConnected
        ? h.empty
        : h.p(
            [h.Class('form-note')],
            ['Connect a wallet on the configured network to submit.'],
          ),
      h.button(
        [
          h.Class('action-button button-orange submit-action'),
          h.Type('submit'),
          h.Disabled(
            submitLocked ||
              !walletConnected ||
              model.factoryInfo._tag !== 'Ready',
          ),
        ],
        [submitLocked ? 'Transaction in progress' : 'Create campaign'],
      ),
    ],
  )
}

const ledgerMetaCopy = (model: Model): string =>
  CampaignListState.match(model.campaigns, {
    Idle: () => `From block ${model.deploymentBlock.toString()}`,
    Loading: () => `Reading from block ${model.deploymentBlock.toString()}…`,
    Failed: () => `From block ${model.deploymentBlock.toString()}`,
    Ready: ({ campaigns }) =>
      `${campaigns.length} ${campaigns.length === 1 ? 'campaign' : 'campaigns'} · from block ${model.deploymentBlock.toString()}`,
  })

const ledgerLayout = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.keyed('div')(
    'ledger-view',
    [h.Class('ledger-layout')],
    [
      h.section(
        [h.Class('ledger-intro'), h.AriaLabelledBy('ledger-title')],
        [
          h.div(
            [h.Class('intro-copy-block')],
            [
              h.p([h.Class('eyebrow')], ['Escrow, not custody']),
              h.h2(
                [h.Id('ledger-title')],
                [
                  'Fund work. ',
                  h.span([h.Class('hero-release')], ['Release proof.']),
                ],
              ),
              h.p(
                [h.Class('intro-copy')],
                [
                  'Money enters a campaign contract. Donors release one milestone at a time. A majority objection returns the funds.',
                ],
              ),
            ],
          ),
          h.aside(
            [h.Class('chain-note')],
            [
              h.p([h.Class('meta-heading')], ['Chain context']),
              h.dl(
                [h.Class('fact-list')],
                [
                  h.div(
                    [],
                    [
                      h.dt([], ['Factory']),
                      h.dd(
                        [],
                        [
                          copyableCode(
                            'factory-address',
                            model.factoryAddress,
                            shortAddress(model.factoryAddress),
                            'factory address',
                            model,
                            h,
                          ),
                        ],
                      ),
                    ],
                  ),
                  h.div(
                    [],
                    [
                      h.dt([], ['Deployment block']),
                      h.dd([], [model.deploymentBlock.toString()]),
                    ],
                  ),
                  FactoryInfoState.match(model.factoryInfo, {
                    Loading: () =>
                      h.div(
                        [],
                        [h.dt([], ['Chain time']), h.dd([], ['Reading…'])],
                      ),
                    Failed: () =>
                      h.div(
                        [],
                        [h.dt([], ['Chain time']), h.dd([], ['Unavailable'])],
                      ),
                    Ready: ({ info }) =>
                      h.div(
                        [],
                        [
                          h.dt([], ['Chain time']),
                          h.dd([], [formatTimestamp(info.chainTimestamp)]),
                        ],
                      ),
                  }),
                ],
              ),
            ],
          ),
        ],
      ),
      wrongNetworkBanner(model, h),
      h.div(
        [h.Class('ledger-grid')],
        [
          h.section(
            [h.Class('ledger-panel'), h.AriaLabelledBy('campaign-list-title')],
            [
              h.div(
                [h.Class('section-heading ledger-heading')],
                [
                  h.div(
                    [],
                    [
                      h.h2([h.Id('campaign-list-title')], ['Campaign ledger']),
                      h.p([h.Class('section-meta')], [ledgerMetaCopy(model)]),
                    ],
                  ),
                  actionButton(
                    'Refresh',
                    Message.ClickedRefreshCampaigns(),
                    CampaignListState.match(model.campaigns, {
                      Idle: () => false,
                      Loading: () => true,
                      Ready: () => false,
                      Failed: () => false,
                    }),
                    h,
                    'button-quiet',
                  ),
                ],
              ),
              campaignListView(model, h),
            ],
          ),
          h.aside(
            [
              h.Class('create-panel'),
              h.AriaLabelledBy('create-campaign-title'),
            ],
            [...cornerBrackets(h), createCampaignForm(model, h)],
          ),
        ],
      ),
    ],
  )

const vaultSplitBarView = (
  detail: CampaignDetail,
  h: HtmlBuilder<Message>,
): Html => {
  const split = vaultSplit(detail)
  if (split.totalEthWei <= 0n) {
    return h.empty
  }
  return h.div(
    [
      h.Class('vault-split'),
      h.Role('region'),
      h.AriaLabel('Escrow vault split'),
    ],
    [
      h.div(
        [h.Class('vault-split-head')],
        [
          h.span([h.Class('meta-heading')], ['Vault split']),
          h.span(
            [h.Class('vault-split-total')],
            [`${formatEthCompact(split.totalEthWei)} ETH locked`],
          ),
        ],
      ),
      h.div(
        [h.Class('vault-split-bar'), h.AriaHidden(true)],
        [
          split.inEscrowWei > 0n
            ? h.span([
                h.Class('vault-seg vault-seg-escrow'),
                h.Style({ flexGrow: String(split.inEscrowPercent) }),
              ])
            : h.empty,
          split.creatorCreditWei > 0n
            ? h.span([
                h.Class('vault-seg vault-seg-credit'),
                h.Style({ flexGrow: String(split.creatorCreditPercent) }),
              ])
            : h.empty,
          split.refundableWei > 0n
            ? h.span([
                h.Class('vault-seg vault-seg-refund'),
                h.Style({ flexGrow: String(split.refundablePercent) }),
              ])
            : h.empty,
          split.lockedDepositWei > 0n
            ? h.span([
                h.Class('vault-seg vault-seg-deposit'),
                h.Style({ flexGrow: String(split.lockedDepositPercent) }),
              ])
            : h.empty,
        ],
      ),
      h.div(
        [h.Class('vault-split-legend')],
        [
          split.inEscrowWei > 0n
            ? h.span(
                [h.Class('vault-legend-item')],
                [
                  h.span([
                    h.Class('vault-swatch vault-seg-escrow'),
                    h.AriaHidden(true),
                  ]),
                  `${formatEthCompact(split.inEscrowWei)} ETH escrow`,
                ],
              )
            : h.empty,
          split.creatorCreditWei > 0n
            ? h.span(
                [h.Class('vault-legend-item')],
                [
                  h.span([
                    h.Class('vault-swatch vault-seg-credit'),
                    h.AriaHidden(true),
                  ]),
                  `${formatEthCompact(split.creatorCreditWei)} ETH credit`,
                ],
              )
            : h.empty,
          split.refundableWei > 0n
            ? h.span(
                [h.Class('vault-legend-item')],
                [
                  h.span([
                    h.Class('vault-swatch vault-seg-refund'),
                    h.AriaHidden(true),
                  ]),
                  `${formatEthCompact(split.refundableWei)} ETH refundable`,
                ],
              )
            : h.empty,
          split.lockedDepositWei > 0n
            ? h.span(
                [h.Class('vault-legend-item')],
                [
                  h.span([
                    h.Class('vault-swatch vault-seg-deposit'),
                    h.AriaHidden(true),
                  ]),
                  `${formatEthCompact(split.lockedDepositWei)} ETH deposit`,
                ],
              )
            : h.empty,
        ],
      ),
    ],
  )
}

const detailHero = (
  model: Model,
  detail: CampaignDetail,
  h: HtmlBuilder<Message>,
): Html => {
  const status = campaignStatusCopy(effectiveCampaignStatus(detail))
  const displayNow = detail.chainTimestamp + BigInt(model.displayClockOffsetSec)
  const deadlinePassed = detail.chainTimestamp >= detail.summary.deadline
  const deadlineRelative = relativeToChain(
    detail.summary.deadline,
    deadlinePassed ? detail.chainTimestamp : displayNow,
  )
  const totalRaisedCopy = formatEthCompact(detail.totalRaised)
  const donorCopy = `${formatEthCompact(detail.donorContribution)} ETH`
  const creditCopy = `${formatEthCompact(detail.creatorWithdrawableAmount)} ETH`

  return h.section(
    [h.Class('detail-hero')],
    [
      h.div(
        [h.Class('detail-title-block')],
        [
          h.p([h.Class('eyebrow')], ['Campaign file']),
          h.h2([], [detail.summary.title]),
          h.div(
            [h.Class('evidence-line')],
            [
              'Creator ',
              copyableCode(
                `creator-${detail.summary.creator}`,
                detail.summary.creator,
                shortAddress(detail.summary.creator),
                'creator address',
                model,
                h,
              ),
              ' / ',
              copyableCode(
                `detail-addr-${detail.summary.address}`,
                detail.summary.address,
                shortAddress(detail.summary.address),
                'campaign address',
                model,
                h,
              ),
            ],
          ),
          h.span([h.Class(`status-badge ${status.className}`)], [status.label]),
        ],
      ),
      h.div(
        [h.Class('funding-block')],
        [
          h.p(
            [
              h.Class('funding-numbers'),
              h.Title(
                `${formatEth(detail.totalRaised)} ETH of ${formatEth(detail.summary.goal)} ETH`,
              ),
            ],
            [
              h.keyed('strong')(
                `raised-${totalRaisedCopy}`,
                [h.Class('eth-readout-val')],
                [totalRaisedCopy],
              ),
              ` ETH of ${formatEthCompact(detail.summary.goal)} ETH`,
            ],
          ),
          progressBar(detail.totalRaised, detail.summary.goal, h),
          h.p(
            [h.Class('funding-deadline')],
            [
              deadlinePassed
                ? `Closed ${deadlineRelative}`
                : `Closes ${deadlineRelative}`,
              h.span(
                [h.Class('time-absolute')],
                [` · ${formatTimestamp(detail.summary.deadline)}`],
              ),
            ],
          ),
          vaultSplitBarView(detail, h),
        ],
      ),
      h.dl(
        [h.Class('detail-facts')],
        [
          h.div(
            [],
            [
              h.dt([], ['Chain time']),
              h.dd([], [formatTimestamp(detail.chainTimestamp)]),
            ],
          ),
          h.div(
            [],
            [
              h.dt([], ['Challenge window']),
              h.dd([], [formatDuration(detail.challengeWindow)]),
            ],
          ),
          h.div(
            [],
            [
              h.dt([], ['Locked deposit']),
              h.dd(
                [h.Title(`${formatEth(detail.lockedDeposit)} ETH`)],
                [`${formatEthCompact(detail.lockedDeposit)} ETH`],
              ),
            ],
          ),
          h.div(
            [],
            [
              h.dt([], ['Your contribution']),
              h.dd(
                [h.Title(`${formatEth(detail.donorContribution)} ETH`)],
                [
                  h.keyed('span')(
                    `donor-${donorCopy}`,
                    [h.Class('eth-readout-val')],
                    [donorCopy],
                  ),
                ],
              ),
            ],
          ),
          h.div(
            [],
            [
              h.dt([], ['Creator credit']),
              h.dd(
                [h.Title(`${formatEth(detail.creatorWithdrawableAmount)} ETH`)],
                [
                  h.keyed('span')(
                    `credit-${creditCopy}`,
                    [h.Class('eth-readout-val')],
                    [creditCopy],
                  ),
                ],
              ),
            ],
          ),
        ],
      ),
    ],
  )
}

const milestoneMetaCopy = (
  detail: CampaignDetail,
  milestone: MilestoneValue,
  displayNow: bigint,
): string => {
  const objectionCopy = `${formatEth(milestone.objectionWeight)} / ${formatEth(milestone.quorum)} ETH objection`
  return MilestoneStatus.match(milestone.status, {
    Pending: () =>
      `Awaiting delivery · quorum ${formatEth(milestone.quorum)} ETH`,
    ChallengeWindow: () => {
      const windowClosed = detail.chainTimestamp >= milestone.windowEndsAt
      const windowCopy = windowClosed
        ? `closed ${relativeToChain(milestone.windowEndsAt, detail.chainTimestamp)}`
        : `closes ${relativeToChain(milestone.windowEndsAt, displayNow)}`
      return `Delivered ${formatTimestamp(milestone.deliveredAt)} · window ${windowCopy} (${formatTimestamp(milestone.windowEndsAt)}) · ${objectionCopy}`
    },
    Released: () =>
      `Delivered ${formatTimestamp(milestone.deliveredAt)} · window ended ${formatTimestamp(milestone.windowEndsAt)} · ${objectionCopy}`,
    Vetoed: () =>
      `Delivered ${formatTimestamp(milestone.deliveredAt)} · vetoed at ${objectionCopy}`,
  })
}

const milestoneRow = (
  model: Model,
  detail: CampaignDetail,
  milestone: MilestoneValue,
  h: HtmlBuilder<Message>,
): Html => {
  const status = milestoneStatusCopy(milestone.status)
  const displayNow = detail.chainTimestamp + BigInt(model.displayClockOffsetSec)
  const locked =
    isWriteLocked(model.transaction) || !walletCanWrite(model.wallet)
  const maybeAccount = walletAccount(model)
  const isCreator = Option.match(maybeAccount, {
    onNone: () => false,
    onSome: account => sameAddress(account, detail.summary.creator),
  })
  const showDeliver =
    isCreator &&
    milestone.status._tag === 'Pending' &&
    effectiveCampaignStatus(detail)._tag === 'Active'
  const showObject = canObject(detail, milestone)
  const showRelease = canRelease(detail, milestone)
  const maybeVetoPreview = showObject
    ? vetoImpactPreview(detail, milestone)
    : Option.none()
  const evidenceDraft = evidenceDraftFor(model, milestone.id)
  const evidenceNote = evidenceNoteFor(model, milestone.id)
  const evidenceError = errorText(evidenceDraft.maybeError, 'evidence')
  const isHighlighted = Option.match(model.maybeHighlightedMilestoneId, {
    onNone: () => false,
    onSome: id => id === milestone.id,
  })
  const elapsedPercent =
    milestone.status._tag === 'ChallengeWindow'
      ? challengeWindowElapsedPercent(milestone, displayNow)
      : undefined

  return h.keyed('li')(
    String(milestone.id),
    [
      h.Id(`milestone-entry-${milestone.id}`),
      h.Class(
        `milestone-entry ${status.nodeClass}${isHighlighted ? ' is-stage-highlighted' : ''}`,
      ),
      h.OnMouseEnter(
        Message.HoveredMilestone({
          maybeMilestoneId: Option.some(milestone.id),
        }),
      ),
      h.OnMouseLeave(
        Message.HoveredMilestone({ maybeMilestoneId: Option.none() }),
      ),
    ],
    [
      h.span([h.Class('timeline-node'), h.AriaHidden(true)]),
      h.div(
        [h.Class('milestone-heading')],
        [
          h.h3(
            [
              h.Class('milestone-title'),
              h.Title(`${formatEth(milestone.amount)} ETH`),
            ],
            [
              `${String(milestone.id + 1).padStart(2, '0')} · ${formatEthCompact(milestone.amount)} ETH`,
            ],
          ),
          h.span([h.Class(`status-badge ${status.className}`)], [status.label]),
        ],
      ),
      h.p(
        [h.Class('milestone-meta')],
        [milestoneMetaCopy(detail, milestone, displayNow)],
      ),
      milestone.status._tag === 'ChallengeWindow'
        ? quorumMeterView(milestone, h, elapsedPercent)
        : h.empty,
      Option.match(milestone.maybeEvidenceHash, {
        onNone: () => h.empty,
        onSome: hash =>
          h.div(
            [h.Class('evidence-line')],
            [
              'Evidence ',
              copyableCode(
                `evidence-${milestone.id}`,
                hash,
                shortHash(hash),
                'evidence hash',
                model,
                h,
              ),
            ],
          ),
      }),
      milestone.donorObjected
        ? h.p(
            [h.Class('donor-flag')],
            ['Your wallet objected to this milestone.'],
          )
        : h.empty,
      showDeliver
        ? h.form(
            [
              h.Class('milestone-action-form'),
              h.OnSubmit(
                Message.SubmittedDeliver({
                  campaign: detail.summary.address,
                  milestoneId: milestone.id,
                }),
              ),
            ],
            [
              h.div(
                [h.Class('evidence-hasher')],
                [
                  h.label(
                    [h.For(`evidence-note-${milestone.id}`)],
                    [`Evidence note or CID for milestone ${milestone.id + 1}`],
                  ),
                  h.div(
                    [h.Class('evidence-hasher-row')],
                    [
                      h.input([
                        h.Id(`evidence-note-${milestone.id}`),
                        h.Name('evidenceNote'),
                        h.Type('text'),
                        h.Placeholder('ipfs://bafy... or release tag'),
                        h.Value(evidenceNote),
                        h.Disabled(locked),
                        h.OnInput(value =>
                          Message.UpdatedEvidenceNote({
                            milestoneId: milestone.id,
                            value,
                          }),
                        ),
                      ]),
                      actionButton(
                        'Hash to 0x',
                        Message.ClickedHashEvidenceNote({
                          milestoneId: milestone.id,
                        }),
                        locked,
                        h,
                        'button-outline',
                      ),
                    ],
                  ),
                ],
              ),
              h.label(
                [h.For(`evidence-${milestone.id}`)],
                [`Evidence hash for milestone ${milestone.id + 1}`],
              ),
              h.input([
                h.Id(`evidence-${milestone.id}`),
                h.Name('evidenceHash'),
                h.Type('text'),
                h.Placeholder('0x followed by 64 hex characters'),
                h.Value(evidenceDraft.value),
                h.Required(true),
                h.Disabled(locked),
                h.AriaInvalid(evidenceError !== ''),
                h.AriaDescribedBy(
                  evidenceError === '' ? '' : `evidence-${milestone.id}-error`,
                ),
                h.OnInput(value =>
                  Message.UpdatedEvidence({ milestoneId: milestone.id, value }),
                ),
              ]),
              evidenceError === ''
                ? h.empty
                : h.p(
                    [
                      h.Id(`evidence-${milestone.id}-error`),
                      h.Class('field-error'),
                    ],
                    [evidenceError],
                  ),
              h.button(
                [
                  h.Class('action-button button-orange'),
                  h.Type('submit'),
                  h.Disabled(locked),
                ],
                ['Deliver with evidence hash'],
              ),
            ],
          )
        : h.empty,
      Option.match(maybeVetoPreview, {
        onNone: () => h.empty,
        onSome: preview =>
          h.p(
            [h.Class('veto-preview')],
            [
              `Your ${formatEthCompact(preview.donorWeight)} ETH moves objection weight ${preview.currentPercent}% -> ${preview.projectedPercent}% (${preview.triggersVeto ? 'triggers veto > 50%' : 'below > 50% veto quorum'}).`,
            ],
          ),
      }),
      showObject || showRelease
        ? h.div(
            [h.Class('milestone-actions')],
            [
              showObject
                ? holdActionButton(
                    'Object',
                    'Hold 1.2s or press Enter to cast veto weight',
                    Message.ClickedObject({
                      campaign: detail.summary.address,
                      milestoneId: milestone.id,
                    }),
                    locked,
                    h,
                    'button-outline',
                  )
                : h.empty,
              showRelease
                ? actionButton(
                    'Release',
                    Message.ClickedRelease({
                      campaign: detail.summary.address,
                      milestoneId: milestone.id,
                    }),
                    locked,
                    h,
                    'button-moss',
                  )
                : h.empty,
            ],
          )
        : h.empty,
    ],
  )
}

const milestoneList = (
  model: Model,
  detail: CampaignDetail,
  h: HtmlBuilder<Message>,
): Html =>
  h.section(
    [h.Class('milestones-panel'), h.AriaLabelledBy('milestones-title')],
    [
      h.div(
        [h.Class('section-heading')],
        [
          h.h2([h.Id('milestones-title')], ['Milestone ledger']),
          h.p(
            [h.Class('section-meta')],
            [
              'Delivery anchors an evidence hash. Donors can object during the challenge window. Anyone can release after it closes.',
            ],
          ),
        ],
      ),
      EffectArray.match(detail.milestones, {
        onEmpty: () =>
          h.div(
            [h.Class('empty-state')],
            [h.p([], ['This campaign has no milestones.'])],
          ),
        onNonEmpty: milestones =>
          h.ol(
            [h.Class('milestone-list')],
            milestones.map(milestone =>
              milestoneRow(model, detail, milestone, h),
            ),
          ),
      }),
    ],
  )

const controlsReasonView = (
  model: Model,
  detail: CampaignDetail,
  canContribute: boolean,
  canFinalize: boolean,
  hasAnyAction: boolean,
  h: HtmlBuilder<Message>,
): Html => {
  const status = effectiveCampaignStatus(detail)
  const txLocked = isWriteLocked(model.transaction)

  return WalletState.match(model.wallet, {
    Disconnected: () =>
      h.div(
        [h.Class('controls-reason')],
        [
          h.div(
            [h.Class('controls-status')],
            [
              h.span([h.Class('status-dot dot-orange'), h.AriaHidden(true)]),
              h.p(
                [],
                [
                  canContribute
                    ? 'Connect a wallet to contribute. Reading works without one.'
                    : canFinalize
                      ? 'Connect a wallet to finalize this campaign.'
                      : 'Connect a wallet to sign campaign actions. Reading works without one.',
                ],
              ),
            ],
          ),
          actionButton(
            'Connect wallet',
            Message.ClickedConnectWallet(),
            txLocked,
            h,
          ),
        ],
      ),
    Connecting: () =>
      h.div(
        [h.Class('controls-status')],
        [
          h.span([h.Class('status-dot dot-orange'), h.AriaHidden(true)]),
          h.p([], ['Connecting wallet…']),
        ],
      ),
    Failed: () =>
      h.div(
        [h.Class('controls-reason')],
        [
          h.div(
            [h.Class('controls-status')],
            [
              h.span([h.Class('status-dot dot-danger'), h.AriaHidden(true)]),
              h.p([], ['Wallet connection failed. Reconnect to sign actions.']),
            ],
          ),
          actionButton(
            'Retry wallet connection',
            Message.ClickedConnectWallet(),
            txLocked,
            h,
          ),
        ],
      ),
    WrongNetwork: () =>
      h.div(
        [h.Class('controls-status')],
        [
          h.span([h.Class('status-dot dot-danger'), h.AriaHidden(true)]),
          h.p(
            [],
            [
              `Switch to ${model.networkName} (chain ${model.expectedChainId}) to sign actions.`,
            ],
          ),
        ],
      ),
    Connected: () => {
      if (hasAnyAction) {
        return h.empty
      }
      const { dotClass, reason } = CampaignStatus.match(status, {
        Funding: () => ({
          dotClass: 'dot-moss',
          reason: 'Goal reached. Waiting for the deadline to finalize.',
        }),
        Active: () => ({
          dotClass: 'dot-moss',
          reason:
            'Active. Deliveries, objections, and releases happen on the milestone timeline.',
        }),
        Completed: () => ({
          dotClass: 'dot-moss',
          reason: 'Completed. All milestones released. Nothing left to sign.',
        }),
        Failed: () => ({
          dotClass: 'dot-danger',
          reason: 'Campaign failed. This wallet has no contribution to refund.',
        }),
        Canceled: () => ({
          dotClass: 'dot-danger',
          reason:
            'Campaign canceled. This wallet has no contribution to refund.',
        }),
      })
      return h.div(
        [h.Class('controls-reason')],
        [
          h.div(
            [h.Class('controls-status')],
            [
              h.span([h.Class(`status-dot ${dotClass}`), h.AriaHidden(true)]),
              h.p([], [reason]),
            ],
          ),
          h.p(
            [h.Class('action-note')],
            [`Your contribution: ${formatEth(detail.donorContribution)} ETH`],
          ),
        ],
      )
    },
  })
}

const campaignActions = (
  model: Model,
  detail: CampaignDetail,
  h: HtmlBuilder<Message>,
): Html => {
  const status = effectiveCampaignStatus(detail)
  const locked =
    isWriteLocked(model.transaction) || !walletCanWrite(model.wallet)
  const maybeAccount = walletAccount(model)
  const isCreator = Option.match(maybeAccount, {
    onNone: () => false,
    onSome: account => sameAddress(account, detail.summary.creator),
  })
  const contributionErrorText = errorText(
    model.maybeContributionError,
    'contribution',
  )
  const canContribute =
    status._tag === 'Funding' && detail.totalRaised < detail.summary.goal
  const canFinalize =
    detail.storedStatus._tag === 'Funding' &&
    detail.chainTimestamp >= detail.summary.deadline
  const canRefund =
    (status._tag === 'Failed' || status._tag === 'Canceled') &&
    detail.donorContribution > 0n
  const canWithdraw =
    status._tag === 'Completed' &&
    isCreator &&
    detail.creatorWithdrawableAmount > 0n
  const hasAnyAction = canContribute || canFinalize || canRefund || canWithdraw

  return h.aside(
    [h.Class('campaign-actions')],
    [
      ...cornerBrackets(h),
      h.div([h.Class('section-heading')], [h.h2([], ['Campaign controls'])]),
      controlsReasonView(
        model,
        detail,
        canContribute,
        canFinalize,
        hasAnyAction,
        h,
      ),
      canContribute
        ? h.form(
            [
              h.Class('contribution-form'),
              h.OnSubmit(
                Message.SubmittedContribution({
                  campaign: detail.summary.address,
                }),
              ),
            ],
            [
              h.label([h.For('contribution-amount')], ['Contribution in ETH']),
              h.input([
                h.Id('contribution-amount'),
                h.Name('contribution'),
                h.Type('text'),
                h.InputMode('decimal'),
                h.Placeholder('1'),
                h.Value(model.contributionInput),
                h.Required(true),
                h.Disabled(locked),
                h.AriaInvalid(contributionErrorText !== ''),
                h.AriaDescribedBy(
                  contributionErrorText === '' ? '' : 'contribution-error',
                ),
                h.OnInput(value => Message.UpdatedContribution({ value })),
              ]),
              contributionErrorText === ''
                ? h.empty
                : h.p(
                    [h.Id('contribution-error'), h.Class('field-error')],
                    [contributionErrorText],
                  ),
              h.button(
                [
                  h.Class('action-button button-orange'),
                  h.Type('submit'),
                  h.Disabled(locked),
                ],
                ['Contribute'],
              ),
            ],
          )
        : h.empty,
      canFinalize
        ? actionButton(
            'Finalize outcome',
            Message.ClickedFinalize({ campaign: detail.summary.address }),
            locked,
            h,
            'button-moss',
          )
        : h.empty,
      canRefund
        ? holdActionButton(
            'Claim refund',
            'Hold 1.2s or press Enter to claim your full refund',
            Message.ClickedClaimRefund({ campaign: detail.summary.address }),
            locked,
            h,
            'button-outline',
          )
        : h.empty,
      canWithdraw
        ? actionButton(
            'Withdraw creator credit',
            Message.ClickedWithdraw({ campaign: detail.summary.address }),
            locked,
            h,
            'button-moss',
          )
        : h.empty,
      hasAnyAction
        ? h.p(
            [h.Class('action-note')],
            [
              'Every write waits for a wallet signature and a chain receipt. Other writes stay disabled while one is active.',
            ],
          )
        : h.empty,
    ],
  )
}

const activityLogView = (
  model: Model,
  detail: CampaignDetail,
  h: HtmlBuilder<Message>,
): Html => {
  if (EffectArray.isReadonlyArrayEmpty(detail.activity)) {
    return h.empty
  }
  return h.section(
    [h.Class('activity-panel'), h.AriaLabel('On-chain activity')],
    [
      h.div(
        [h.Class('section-heading')],
        [
          h.p([h.Class('eyebrow')], ['On-chain activity']),
          h.p(
            [h.Class('section-meta')],
            [
              `${detail.activity.length} recent ${detail.activity.length === 1 ? 'event' : 'events'} anchored from block ${detail.summary.deploymentBlock.toString()}`,
            ],
          ),
        ],
      ),
      h.ol(
        [h.Class('activity-list')],
        detail.activity.map(event =>
          h.keyed('li')(
            event.id,
            [h.Class('activity-row')],
            [
              h.span(
                [
                  h.Class(
                    `activity-kind activity-kind-${event.kind.toLowerCase()}`,
                  ),
                ],
                [event.kind],
              ),
              h.span([h.Class('activity-summary')], [event.summary]),
              h.span(
                [h.Class('activity-meta')],
                [
                  h.span(
                    [h.Class('activity-block')],
                    [`#${event.blockNumber.toString()}`],
                  ),
                  copyableCode(
                    `activity-${event.id}`,
                    event.txHash,
                    shortHash(event.txHash),
                    'transaction hash',
                    model,
                    h,
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    ],
  )
}

const detailLayout = (model: Model, h: HtmlBuilder<Message>): Html =>
  CampaignDetailState.match(model.campaignDetail, {
    Idle: () =>
      h.div(
        [h.Class('empty-state')],
        [h.p([], ['Select a campaign to open its file.'])],
      ),
    Loading: () =>
      h.div(
        [h.Class('loading-state'), h.Role('status')],
        [h.p([], ['Reading campaign state at the latest chain block…'])],
      ),
    Failed: ({ error }) =>
      h.div(
        [h.Class('error-state'), h.Role('alert')],
        [
          h.p([], [error.message]),
          actionButton(
            'Back to ledger',
            Message.ClickedCloseCampaign(),
            false,
            h,
          ),
        ],
      ),
    Ready: ({ detail }) =>
      h.keyed('div')(
        `detail-${detail.summary.address}`,
        [h.Class('detail-layout')],
        [
          h.div(
            [h.Class('detail-top-bar')],
            [
              actionButton(
                'Back to ledger',
                Message.ClickedCloseCampaign(),
                false,
                h,
                'button-quiet back-button',
              ),
              h.button(
                [
                  h.Class('keycap-button'),
                  h.Type('button'),
                  h.AriaLabel('Contract proof'),
                  h.AriaPressed(String(model.proofDrawerOpen)),
                  h.Title('Toggle Campaign.sol proof drawer (P)'),
                  h.OnClick(Message.ToggledProofDrawer()),
                ],
                [keycapView('P', h), h.span([], ['Contract proof'])],
              ),
            ],
          ),
          wrongNetworkBanner(model, h),
          detailHero(model, detail, h),
          escrowStageView(model, detail, h),
          contractProofDrawerView(model, Option.some(detail), h),
          h.div(
            [h.Class('detail-grid')],
            [
              milestoneList(model, detail, h),
              campaignActions(model, detail, h),
            ],
          ),
          activityLogView(model, detail, h),
        ],
      ),
  })

/** Renders the campaign ledger or the selected campaign detail. */
export const applicationView = (model: Model, h: HtmlBuilder<Message>): Html =>
  Option.match(model.maybeSelectedAddress, {
    onNone: () => ledgerLayout(model, h),
    onSome: () => detailLayout(model, h),
  })
