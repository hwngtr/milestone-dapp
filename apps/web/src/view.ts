import { Array as EffectArray, Option } from 'effect'
import type { Html, HtmlBuilder } from 'foldkit/html'

import {
  effectiveCampaignStatus,
  formatEth,
  formatTimestamp,
  isWriteLocked,
  shortAddress,
  walletAccount,
} from './domain'
import { Message } from './message'
import {
  type CampaignDetail,
  CampaignDetailState,
  CampaignListState,
  CampaignStatus,
  type CampaignSummary,
  type FormError,
  Milestone,
  MilestoneStatus,
  type Model,
  TransactionIntent,
  TransactionState,
  WalletState,
} from './model'

type CampaignStatusValue = typeof CampaignStatus.Type
type MilestoneStatusValue = typeof MilestoneStatus.Type
type MilestoneValue = typeof Milestone.Type
type TransactionIntentValue = typeof TransactionIntent.Type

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
): { readonly label: string; readonly className: string } =>
  MilestoneStatus.match(status, {
    Pending: () => ({ label: 'Pending', className: 'status-pending' }),
    ChallengeWindow: () => ({
      label: 'Challenge window',
      className: 'status-window',
    }),
    Vetoed: () => ({ label: 'Vetoed', className: 'status-vetoed' }),
    Released: () => ({ label: 'Released', className: 'status-released' }),
  })

const transactionIntentCopy = (intent: TransactionIntentValue): string =>
  TransactionIntent.match(intent, {
    CreateCampaign: () => 'Create campaign',
    Contribute: () => 'Contribute',
    Deliver: () => 'Deliver milestone',
    Object: () => 'Object to milestone',
    Release: () => 'Release milestone',
    Finalize: () => 'Finalize outcome',
    ClaimRefund: () => 'Claim refund',
    Withdraw: () => 'Withdraw creator credit',
  })

const shortHash = (hash: `0x${string}`): string =>
  `${hash.slice(0, 10)}…${hash.slice(-8)}`

const errorText = (
  maybeError: Option.Option<FormError>,
  field: FormError['field'],
): string =>
  Option.match(maybeError, {
    onNone: () => '',
    onSome: error => (error.field === field ? error.message : ''),
  })

const actionButton = (
  label: string,
  message: Message,
  disabled: boolean,
  h: HtmlBuilder<Message>,
  variant = '',
): Html =>
  h.button(
    [
      h.Class(`action-button ${variant}`.trim()),
      h.Type('button'),
      h.Disabled(disabled),
      h.OnClick(message),
    ],
    [label],
  )

const walletPanel = (model: Model, h: HtmlBuilder<Message>): Html => {
  const locked = isWriteLocked(model.transaction)
  return h.div(
    [h.Class('wallet-panel')],
    [
      h.span(
        [h.Class('network-badge')],
        [`${model.networkName} / ${model.expectedChainId}`],
      ),
      WalletState.match(model.wallet, {
        Disconnected: () =>
          actionButton(
            'Connect wallet',
            Message.ClickedConnectWallet(),
            locked,
            h,
            'button-light',
          ),
        Connecting: () =>
          h.p(
            [h.Class('wallet-state'), h.Role('status')],
            ['Connecting wallet…'],
          ),
        Connected: ({ account }) =>
          h.div(
            [h.Class('wallet-identity')],
            [
              h.span([h.Class('wallet-state')], ['Connected']),
              h.code([], [shortAddress(account)]),
            ],
          ),
        WrongNetwork: ({ account, chainId }) =>
          h.div(
            [h.Class('wallet-identity wallet-wrong')],
            [
              h.span([], [`Wrong network ${chainId}`]),
              h.code([], [shortAddress(account)]),
              actionButton(
                'Switch network',
                Message.ClickedSwitchNetwork(),
                locked,
                h,
                'button-orange',
              ),
            ],
          ),
        Failed: ({ error }) =>
          h.div(
            [h.Class('wallet-identity wallet-failed'), h.Role('alert')],
            [
              h.span([], [error.message]),
              actionButton(
                'Retry wallet connection',
                Message.ClickedConnectWallet(),
                locked,
                h,
                'button-light',
              ),
            ],
          ),
      }),
    ],
  )
}

const wrongNetworkBanner = (model: Model, h: HtmlBuilder<Message>): Html =>
  WalletState.match(model.wallet, {
    Disconnected: () => h.empty,
    Connecting: () => h.empty,
    Connected: () => h.empty,
    WrongNetwork: () =>
      h.div(
        [h.Class('network-warning'), h.Role('alert')],
        [
          h.p(
            [],
            [
              `This app reads ${model.networkName}. Switch MetaMask to chain ${model.expectedChainId} to submit a transaction.`,
            ],
          ),
          actionButton(
            'Switch to configured network',
            Message.ClickedSwitchNetwork(),
            isWriteLocked(model.transaction),
            h,
            'button-orange',
          ),
        ],
      ),
    Failed: () => h.empty,
  })

const campaignRow = (
  campaign: CampaignSummary,
  index: number,
  h: HtmlBuilder<Message>,
): Html =>
  h.keyed('li')(
    campaign.address,
    [h.Class('ledger-row')],
    [
      h.span([h.Class('row-index')], [String(index + 1).padStart(2, '0')]),
      h.div(
        [h.Class('row-title')],
        [
          h.button(
            [
              h.Class('campaign-open'),
              h.OnClick(
                Message.SelectedCampaign({ address: campaign.address }),
              ),
              h.AriaLabel(`Open campaign ${campaign.title}`),
            ],
            [campaign.title],
          ),
          h.span([], [shortAddress(campaign.address)]),
        ],
      ),
      h.div(
        [h.Class('row-fact')],
        [
          h.span([], ['Goal']),
          h.strong([], [`${formatEth(campaign.goal)} ETH`]),
        ],
      ),
      h.div(
        [h.Class('row-fact row-deadline')],
        [
          h.span([], ['Deadline']),
          h.strong([], [formatTimestamp(campaign.deadline)]),
        ],
      ),
      h.span([h.Class('row-arrow'), h.AriaHidden(true)], ['↗']),
    ],
  )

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
            rows.map((campaign, index) => campaignRow(campaign, index, h)),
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

const createCampaignForm = (model: Model, h: HtmlBuilder<Message>): Html => {
  const form = model.createForm
  const locked = isWriteLocked(model.transaction)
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
  const maybeDeposit = Option.map(model.maybeFactoryInfo, info =>
    formatEth(info.creationDeposit),
  )

  return h.form(
    [h.Class('create-form'), h.OnSubmit(Message.SubmittedCreateCampaign())],
    [
      h.div(
        [h.Class('section-heading')],
        [
          h.p([h.Class('eyebrow')], ['New entry']),
          h.h2([h.Id('create-campaign-title')], ['Open a campaign']),
          h.p(
            [],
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
          h.Type('datetime-local'),
          h.Value(form.deadline),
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
      createField(
        'create-window',
        'Challenge window in days',
        h.input([
          h.Id('create-window'),
          h.Name('challengeWindow'),
          h.Type('number'),
          h.Min('1'),
          h.Max('49710'),
          h.Step('1'),
          h.Value(form.challengeWindowDays),
          h.Required(true),
          h.AriaInvalid(windowError !== ''),
          h.AriaDescribedBy(windowError === '' ? '' : 'create-window-error'),
          h.OnInput(value => Message.UpdatedCreateChallengeWindow({ value })),
        ]),
        windowError,
        h,
      ),
      createField(
        'create-milestones',
        'Milestone amounts in ETH',
        h.textarea([
          h.Id('create-milestones'),
          h.Name('milestones'),
          h.Rows(4),
          h.Placeholder('4, 3, 3'),
          h.Value(form.milestoneAmountsEth),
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
      Option.match(maybeDeposit, {
        onNone: () =>
          h.p(
            [h.Class('form-note')],
            ['Reading the factory deposit and chain time…'],
          ),
        onSome: deposit =>
          h.p(
            [h.Class('form-note')],
            [
              `Creation deposit: ${deposit} ETH. It returns when all milestones release.`,
            ],
          ),
      }),
      h.button(
        [
          h.Class('action-button button-orange submit-action'),
          h.Type('submit'),
          h.Disabled(
            locked || !walletConnected || Option.isNone(model.maybeFactoryInfo),
          ),
        ],
        [locked ? 'Transaction in progress' : 'Create campaign'],
      ),
    ],
  )
}

const ledgerLayout = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('ledger-layout')],
    [
      h.section(
        [h.Class('ledger-intro'), h.AriaLabelledBy('ledger-title')],
        [
          h.div(
            [],
            [
              h.p([h.Class('eyebrow')], ['Escrow, not custody']),
              h.h2([h.Id('ledger-title')], ['Fund work. Release proof.']),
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
              h.p([h.Class('eyebrow')], ['Chain context']),
              h.dl(
                [h.Class('fact-list')],
                [
                  h.div(
                    [],
                    [
                      h.dt([], ['Factory']),
                      h.dd(
                        [],
                        [h.code([], [shortAddress(model.factoryAddress)])],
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
                  Option.match(model.maybeFactoryInfo, {
                    onNone: () =>
                      h.div(
                        [],
                        [h.dt([], ['Chain time']), h.dd([], ['Reading…'])],
                      ),
                    onSome: info =>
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
                      h.p([h.Class('eyebrow')], ['Public registry']),
                      h.h2([h.Id('campaign-list-title')], ['Campaign ledger']),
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
            [createCampaignForm(model, h)],
          ),
        ],
      ),
    ],
  )

const progressBar = (
  raised: bigint,
  goal: bigint,
  h: HtmlBuilder<Message>,
): Html => {
  const percent = goal === 0n ? 0 : Number((raised * 100n) / goal)
  return h.div(
    [
      h.Class('funding-progress'),
      h.Role('progressbar'),
      h.AriaLabel('Funding progress'),
      h.AriaValuemin(0),
      h.AriaValuemax(100),
      h.AriaValuenow(percent),
    ],
    [
      h.div([
        h.Class('funding-progress-fill'),
        h.Style({ width: `${percent}%` }),
      ]),
    ],
  )
}

const detailHero = (detail: CampaignDetail, h: HtmlBuilder<Message>): Html => {
  const status = campaignStatusCopy(effectiveCampaignStatus(detail))
  const deadlinePassed = detail.chainTimestamp >= detail.summary.deadline
  return h.section(
    [h.Class('detail-hero')],
    [
      h.div(
        [h.Class('detail-title-block')],
        [
          h.p([h.Class('eyebrow')], ['Campaign file']),
          h.h2([], [detail.summary.title]),
          h.p(
            [],
            [
              'Creator ',
              h.code([], [shortAddress(detail.summary.creator)]),
              ' / ',
              h.code([], [shortAddress(detail.summary.address)]),
            ],
          ),
          h.span([h.Class(`status-badge ${status.className}`)], [status.label]),
        ],
      ),
      h.div(
        [h.Class('funding-block')],
        [
          h.p(
            [h.Class('funding-numbers')],
            [
              h.strong([], [formatEth(detail.totalRaised)]),
              ` ETH of ${formatEth(detail.summary.goal)} ETH`,
            ],
          ),
          progressBar(detail.totalRaised, detail.summary.goal, h),
          h.p(
            [],
            [
              deadlinePassed
                ? 'Deadline passed on chain.'
                : `Closes ${formatTimestamp(detail.summary.deadline)}.`,
            ],
          ),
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
              h.dd([], [`${detail.challengeWindow.toString()} seconds`]),
            ],
          ),
          h.div(
            [],
            [
              h.dt([], ['Locked deposit']),
              h.dd([], [`${formatEth(detail.lockedDeposit)} ETH`]),
            ],
          ),
          h.div(
            [],
            [
              h.dt([], ['Your contribution']),
              h.dd([], [`${formatEth(detail.donorContribution)} ETH`]),
            ],
          ),
          h.div(
            [],
            [
              h.dt([], ['Creator credit']),
              h.dd([], [`${formatEth(detail.creatorWithdrawableAmount)} ETH`]),
            ],
          ),
        ],
      ),
    ],
  )
}

const milestoneCard = (
  model: Model,
  detail: CampaignDetail,
  milestone: MilestoneValue,
  h: HtmlBuilder<Message>,
): Html => {
  const status = milestoneStatusCopy(milestone.status)
  const locked = isWriteLocked(model.transaction)
  const maybeAccount = walletAccount(model)
  const isCreator = Option.match(maybeAccount, {
    onNone: () => false,
    onSome: account => account === detail.summary.creator,
  })
  const isDonor = detail.donorContribution > 0n
  const canDeliver =
    isCreator &&
    milestone.status._tag === 'Pending' &&
    effectiveCampaignStatus(detail)._tag === 'Active'
  const canObject =
    isDonor &&
    milestone.status._tag === 'ChallengeWindow' &&
    !milestone.donorObjected &&
    detail.chainTimestamp < milestone.windowEndsAt
  const canRelease =
    milestone.status._tag === 'ChallengeWindow' &&
    detail.chainTimestamp >= milestone.windowEndsAt
  const evidenceError = errorText(model.maybeEvidenceError, 'evidence')

  return h.keyed('li')(
    String(milestone.id),
    [h.Class('milestone-entry')],
    [
      h.div(
        [h.Class('milestone-heading')],
        [
          h.span(
            [h.Class('milestone-number')],
            [String(milestone.id + 1).padStart(2, '0')],
          ),
          h.div(
            [],
            [
              h.h3([], [`${formatEth(milestone.amount)} ETH`]),
              h.span(
                [h.Class(`status-badge ${status.className}`)],
                [status.label],
              ),
            ],
          ),
        ],
      ),
      h.dl(
        [h.Class('milestone-facts')],
        [
          h.div(
            [],
            [
              h.dt([], ['Objection weight']),
              h.dd([], [`${formatEth(milestone.objectionWeight)} ETH`]),
            ],
          ),
          h.div(
            [],
            [
              h.dt([], ['Quorum']),
              h.dd([], [`${formatEth(milestone.quorum)} ETH`]),
            ],
          ),
          milestone.deliveredAt === 0n
            ? h.div([], [h.dt([], ['Delivered']), h.dd([], ['Not yet'])])
            : h.div(
                [],
                [
                  h.dt([], ['Delivered']),
                  h.dd([], [formatTimestamp(milestone.deliveredAt)]),
                ],
              ),
          milestone.windowEndsAt === 0n
            ? h.div([], [h.dt([], ['Window ends']), h.dd([], ['Not open'])])
            : h.div(
                [],
                [
                  h.dt([], ['Window ends']),
                  h.dd([], [formatTimestamp(milestone.windowEndsAt)]),
                ],
              ),
        ],
      ),
      Option.match(milestone.maybeEvidenceHash, {
        onNone: () =>
          h.p([h.Class('evidence-line')], ['No evidence hash on chain.']),
        onSome: hash =>
          h.p([h.Class('evidence-line')], ['Evidence ', h.code([], [hash])]),
      }),
      milestone.donorObjected
        ? h.p(
            [h.Class('donor-flag')],
            ['Your wallet objected to this milestone.'],
          )
        : h.empty,
      canDeliver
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
              h.label(
                [h.For(`evidence-${milestone.id}`)],
                [`Evidence hash for milestone ${milestone.id + 1}`],
              ),
              h.input([
                h.Id(`evidence-${milestone.id}`),
                h.Name('evidenceHash'),
                h.Type('text'),
                h.Placeholder('0x followed by 64 hex characters'),
                h.Value(model.evidenceInput),
                h.Required(true),
                h.Disabled(locked),
                h.AriaInvalid(evidenceError !== ''),
                h.AriaDescribedBy(
                  evidenceError === '' ? '' : `evidence-${milestone.id}-error`,
                ),
                h.OnInput(value => Message.UpdatedEvidence({ value })),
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
      h.div(
        [h.Class('milestone-actions')],
        [
          canObject
            ? actionButton(
                'Object',
                Message.ClickedObject({
                  campaign: detail.summary.address,
                  milestoneId: milestone.id,
                }),
                locked,
                h,
                'button-outline',
              )
            : h.empty,
          canRelease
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
      ),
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
          h.p([h.Class('eyebrow')], ['Release schedule']),
          h.h2([h.Id('milestones-title')], ['Milestone ledger']),
          h.p(
            [],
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
              milestoneCard(model, detail, milestone, h),
            ),
          ),
      }),
    ],
  )

const campaignActions = (
  model: Model,
  detail: CampaignDetail,
  h: HtmlBuilder<Message>,
): Html => {
  const status = effectiveCampaignStatus(detail)
  const locked = isWriteLocked(model.transaction)
  const maybeAccount = walletAccount(model)
  const isCreator = Option.match(maybeAccount, {
    onNone: () => false,
    onSome: account => account === detail.summary.creator,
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
  const canWithdraw = isCreator && detail.creatorWithdrawableAmount > 0n

  return h.aside(
    [h.Class('campaign-actions')],
    [
      h.div(
        [h.Class('section-heading')],
        [
          h.p([h.Class('eyebrow')], ['Your next action']),
          h.h2([], ['Campaign controls']),
        ],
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
        ? actionButton(
            'Claim refund',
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
      h.p(
        [h.Class('action-note')],
        [
          'Every write waits for a wallet signature and a chain receipt. Other writes stay disabled while one is active.',
        ],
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
      h.div(
        [h.Class('detail-layout')],
        [
          actionButton(
            'Back to ledger',
            Message.ClickedCloseCampaign(),
            false,
            h,
            'button-quiet back-button',
          ),
          wrongNetworkBanner(model, h),
          detailHero(detail, h),
          h.div(
            [h.Class('detail-grid')],
            [
              milestoneList(model, detail, h),
              campaignActions(model, detail, h),
            ],
          ),
        ],
      ),
  })

/** Renders the masthead, network identity, and wallet controls. */
export const mastheadView = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.header(
    [h.Class('masthead')],
    [
      h.div(
        [h.Class('brand-lockup')],
        [
          h.p([h.Class('eyebrow')], ['On-chain escrow / public ledger']),
          h.p([h.Class('wordmark')], ['MILESTONE']),
        ],
      ),
      walletPanel(model, h),
    ],
  )

/** Renders the campaign ledger or the selected campaign detail. */
export const applicationView = (model: Model, h: HtmlBuilder<Message>): Html =>
  Option.match(model.maybeSelectedAddress, {
    onNone: () => ledgerLayout(model, h),
    onSome: () => detailLayout(model, h),
  })

/** Renders signing, pending, receipt, rejection, and failure feedback. */
export const transactionFeedbackView = (
  model: Model,
  h: HtmlBuilder<Message>,
): Html =>
  TransactionState.match(model.transaction, {
    Idle: () => h.empty,
    Signing: ({ intent }) =>
      h.div(
        [h.Class('transaction-feedback transaction-signing'), h.Role('status')],
        [
          h.strong([], ['Signing']),
          h.p([], [`${transactionIntentCopy(intent)}. Confirm in MetaMask.`]),
        ],
      ),
    Pending: ({ intent, hash }) =>
      h.div(
        [h.Class('transaction-feedback transaction-pending'), h.Role('status')],
        [
          h.strong([], ['Pending']),
          h.p([], [`${transactionIntentCopy(intent)}. Waiting for a receipt.`]),
          h.code([], [shortHash(hash)]),
        ],
      ),
    Confirmed: ({ intent, hash, blockNumber }) =>
      h.div(
        [
          h.Class('transaction-feedback transaction-confirmed'),
          h.Role('status'),
        ],
        [
          h.strong([], ['Confirmed']),
          h.p(
            [],
            [`${transactionIntentCopy(intent)} in block ${blockNumber}.`],
          ),
          h.code([], [shortHash(hash)]),
          actionButton(
            'Dismiss',
            Message.DismissedTransactionFeedback(),
            false,
            h,
            'button-quiet',
          ),
        ],
      ),
    Reverted: ({ intent, hash, blockNumber }) =>
      h.div(
        [h.Class('transaction-feedback transaction-reverted'), h.Role('alert')],
        [
          h.strong([], ['Reverted']),
          h.p(
            [],
            [
              `${transactionIntentCopy(intent)} reverted in block ${blockNumber}. No state change from this transaction remains.`,
            ],
          ),
          h.code([], [shortHash(hash)]),
          actionButton(
            'Dismiss',
            Message.DismissedTransactionFeedback(),
            false,
            h,
            'button-quiet',
          ),
        ],
      ),
    WalletRejected: ({ intent, error }) =>
      h.div(
        [h.Class('transaction-feedback transaction-rejected'), h.Role('alert')],
        [
          h.strong([], ['Wallet rejected']),
          h.p([], [`${transactionIntentCopy(intent)}. ${error.message}`]),
          actionButton(
            'Dismiss',
            Message.DismissedTransactionFeedback(),
            false,
            h,
            'button-quiet',
          ),
        ],
      ),
    Failed: ({ intent, error }) =>
      h.div(
        [h.Class('transaction-feedback transaction-failed'), h.Role('alert')],
        [
          h.strong([], ['Failed']),
          h.p([], [`${transactionIntentCopy(intent)}. ${error.message}`]),
          actionButton(
            'Dismiss',
            Message.DismissedTransactionFeedback(),
            false,
            h,
            'button-quiet',
          ),
        ],
      ),
  })
