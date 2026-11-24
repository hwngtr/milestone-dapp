import { Array as EffectArray, Option } from 'effect'
import type { Update } from 'foldkit'
import type { Document, HtmlBuilder } from 'foldkit/html'
import { modifyFields } from 'foldkit/struct'

import { ChainService } from './chain'
import {
  ConnectWallet,
  LoadCampaignDetail,
  LoadCampaigns,
  LoadFactoryInfo,
  ReadWallet,
  SubmitTransaction,
  SwitchNetwork,
  WaitForReceipt,
} from './commands'
import type { AppConfig } from './config'
import {
  canObject,
  canRelease,
  contributionError,
  effectiveCampaignStatus,
  evidenceDraftFor,
  isWriteLocked,
  parseContributionAmount,
  parseEvidenceHash,
  sameAddress,
  validateCreateForm,
  walletAccount,
  walletStateFromSnapshot,
} from './domain'
import { Message as DomainMessage } from './message'
import {
  Address,
  type CampaignDetail,
  CampaignDetailState,
  CampaignListState,
  CreateCampaignValidation,
  Model as DomainModel,
  EvidenceDraft,
  FormError,
  type Milestone,
  TransactionIntent,
  TransactionReceipt,
  TransactionState,
  WalletState,
} from './model'
import { applicationView } from './view'
import { mastheadView, transactionFeedbackView } from './view/shell'

export const Model = DomainModel
/** Root application state encoded for Foldkit DevTools. */
export type Model = typeof Model.Type

export const Message = DomainMessage
/** Facts accepted by the root reducer. */
export type Message = typeof Message.Type

type CampaignAddress = typeof Address.Type
type UpdateReturn = Update.Return<Model, Message, ChainService>

const connectedWriteAccount = (model: Model): Option.Option<CampaignAddress> =>
  WalletState.match(model.wallet, {
    Disconnected: () => Option.none(),
    Connecting: () => Option.none(),
    Connected: ({ account }) => Option.some(account),
    WrongNetwork: () => Option.none(),
    Failed: () => Option.none(),
  })

const selectedDetail = (
  model: Model,
  campaign: CampaignAddress,
): Option.Option<CampaignDetail> =>
  CampaignDetailState.match(model.campaignDetail, {
    Idle: () => Option.none(),
    Loading: () => Option.none(),
    Ready: ({ detail }) =>
      detail.summary.address === campaign ? Option.some(detail) : Option.none(),
    Failed: () => Option.none(),
  })

const startCampaignDetailLoad = (
  model: Model,
  campaign: CampaignAddress,
): UpdateReturn => {
  const requestId = model.detailRequestId + 1
  return {
    model: modifyFields(model, { detailRequestId: () => requestId }),
    commands: [
      LoadCampaignDetail({
        campaign,
        requestId,
        maybeAccount: walletAccount(model),
      }),
    ],
  }
}

const refreshUpdate = (model: Model): UpdateReturn => {
  const refreshingModel = modifyFields(model, {
    campaigns: () => CampaignListState.Loading(),
  })
  return Option.match(refreshingModel.maybeSelectedAddress, {
    onNone: () => ({
      model: refreshingModel,
      commands: [LoadCampaigns(), LoadFactoryInfo()],
    }),
    onSome: campaign => {
      const detailLoad = startCampaignDetailLoad(refreshingModel, campaign)
      return {
        model: detailLoad.model,
        commands: [
          LoadCampaigns(),
          LoadFactoryInfo(),
          ...(detailLoad.commands ?? []),
        ],
      }
    },
  })
}

const applyWalletSnapshot = (
  model: Model,
  maybeSnapshot: Parameters<typeof walletStateFromSnapshot>[0],
  expectedChainId: number,
): UpdateReturn => {
  const nextModel = modifyFields(model, {
    wallet: () => walletStateFromSnapshot(maybeSnapshot, expectedChainId),
  })
  return Option.match(nextModel.maybeSelectedAddress, {
    onNone: () => ({ model: nextModel }),
    onSome: campaign =>
      startCampaignDetailLoad(
        modifyFields(nextModel, {
          campaignDetail: () => CampaignDetailState.Loading(),
        }),
        campaign,
      ),
  })
}

const setCreateFormError = (model: Model, error: FormError): Model =>
  modifyFields(model, {
    createForm: form =>
      modifyFields(form, { maybeError: () => Option.some(error) }),
  })

const writeEvidenceDraft = (model: Model, draft: EvidenceDraft): Model =>
  modifyFields(model, {
    evidenceDrafts: drafts => {
      const index = drafts.findIndex(
        current => current.milestoneId === draft.milestoneId,
      )
      return index === -1
        ? EffectArray.append(drafts, draft)
        : drafts.map((current, draftIndex) =>
            draftIndex === index ? draft : current,
          )
    },
  })

const setEvidenceDraftError = (
  model: Model,
  milestoneId: number,
  message: string,
): Model =>
  writeEvidenceDraft(
    model,
    modifyFields(evidenceDraftFor(model, milestoneId), {
      maybeError: () => Option.some({ field: 'evidence', message }),
    }),
  )

const startTransaction = (
  model: Model,
  intent: TransactionIntent,
): UpdateReturn => ({
  model: modifyFields(model, {
    transaction: () => TransactionState.Signing({ intent }),
  }),
  commands: [SubmitTransaction({ intent })],
})

const startCampaignTransaction = (
  model: Model,
  intent: TransactionIntent,
): UpdateReturn =>
  isWriteLocked(model.transaction) ||
  Option.isNone(connectedWriteAccount(model))
    ? { model }
    : startTransaction(model, intent)

type MilestoneTransactionIntent = Extract<
  TransactionIntent,
  { readonly _tag: 'Object' | 'Release' }
>

const startMilestoneTransaction = (
  model: Model,
  intent: MilestoneTransactionIntent,
  canAct: (detail: CampaignDetail, milestone: Milestone) => boolean,
): UpdateReturn =>
  Option.match(selectedDetail(model, intent.campaign), {
    onNone: () => ({ model }),
    onSome: detail =>
      Option.match(
        EffectArray.findFirst(
          detail.milestones,
          milestone => milestone.id === intent.milestoneId,
        ),
        {
          onNone: () => ({ model }),
          onSome: milestone =>
            canAct(detail, milestone)
              ? startCampaignTransaction(model, intent)
              : { model },
        },
      ),
  })

const walletRequiredMessage = (networkName: string): string =>
  `Connect a wallet on ${networkName} before you submit this action.`

// UPDATE

/** Applies one root Message and returns the next Model and optional Commands. */
export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    ClickedConnectWallet: () => ({
      model: modifyFields(model, { wallet: () => WalletState.Connecting() }),
      commands: [ConnectWallet()],
    }),
    ClickedSwitchNetwork: () => ({
      model: modifyFields(model, { wallet: () => WalletState.Connecting() }),
      commands: [SwitchNetwork()],
    }),
    WalletChanged: () => ({ model, commands: [ReadWallet()] }),
    CompletedReadWallet: ({ maybeSnapshot }) =>
      applyWalletSnapshot(model, maybeSnapshot, model.expectedChainId),
    FailedReadWallet: ({ error }) => ({
      model: modifyFields(model, {
        wallet: () => WalletState.Failed({ error }),
      }),
    }),
    CompletedConnectWallet: ({ snapshot }) =>
      applyWalletSnapshot(model, Option.some(snapshot), model.expectedChainId),
    FailedConnectWallet: ({ error }) => ({
      model: modifyFields(model, {
        wallet: () => WalletState.Failed({ error }),
      }),
    }),
    CompletedSwitchNetwork: ({ snapshot }) =>
      applyWalletSnapshot(model, Option.some(snapshot), model.expectedChainId),
    FailedSwitchNetwork: ({ error }) => ({
      model: modifyFields(model, {
        wallet: () => WalletState.Failed({ error }),
      }),
    }),
    ClickedRefreshCampaigns: () => refreshUpdate(model),
    CompletedLoadCampaigns: ({ campaigns }) => ({
      model: modifyFields(model, {
        campaigns: () => CampaignListState.Ready({ campaigns }),
      }),
    }),
    FailedLoadCampaigns: ({ error }) => ({
      model: modifyFields(model, {
        campaigns: () => CampaignListState.Failed({ error }),
      }),
    }),
    SelectedCampaign: ({ address }) =>
      startCampaignDetailLoad(
        modifyFields(model, {
          maybeSelectedAddress: () => Option.some(address),
          campaignDetail: () => CampaignDetailState.Loading(),
          contributionInput: () => '',
          maybeContributionError: () => Option.none(),
          evidenceDrafts: () => [],
        }),
        address,
      ),
    ClickedCloseCampaign: () => ({
      model: modifyFields(model, {
        maybeSelectedAddress: () => Option.none(),
        campaignDetail: () => CampaignDetailState.Idle(),
        contributionInput: () => '',
        maybeContributionError: () => Option.none(),
        evidenceDrafts: () => [],
      }),
    }),
    CompletedLoadCampaignDetail: ({ address, requestId, detail }) => {
      if (
        requestId !== model.detailRequestId ||
        detail.summary.address !== address
      ) {
        return { model }
      }
      return Option.match(model.maybeSelectedAddress, {
        onNone: () => ({ model }),
        onSome: selected =>
          selected === address
            ? {
                model: modifyFields(model, {
                  campaignDetail: () => CampaignDetailState.Ready({ detail }),
                  maybeContributionError: () => Option.none(),
                }),
              }
            : { model },
      })
    },
    FailedLoadCampaignDetail: ({ address, requestId, error }) => {
      if (requestId !== model.detailRequestId) {
        return { model }
      }
      return Option.match(model.maybeSelectedAddress, {
        onNone: () => ({ model }),
        onSome: selected =>
          selected === address
            ? {
                model: modifyFields(model, {
                  campaignDetail: () => CampaignDetailState.Failed({ error }),
                }),
              }
            : { model },
      })
    },
    UpdatedCreateTitle: ({ value }) => ({
      model: modifyFields(model, {
        createForm: form =>
          modifyFields(form, {
            title: () => value,
            maybeError: () => Option.none(),
          }),
      }),
    }),
    UpdatedCreateGoal: ({ value }) => ({
      model: modifyFields(model, {
        createForm: form =>
          modifyFields(form, {
            goalEth: () => value,
            maybeError: () => Option.none(),
          }),
      }),
    }),
    UpdatedCreateDeadline: ({ value }) => ({
      model: modifyFields(model, {
        createForm: form =>
          modifyFields(form, {
            deadline: () => value,
            maybeError: () => Option.none(),
          }),
      }),
    }),
    UpdatedCreateChallengeWindow: ({ value }) => ({
      model: modifyFields(model, {
        createForm: form =>
          modifyFields(form, {
            challengeWindowDays: () => value,
            maybeError: () => Option.none(),
          }),
      }),
    }),
    UpdatedCreateMilestones: ({ value }) => ({
      model: modifyFields(model, {
        createForm: form =>
          modifyFields(form, {
            milestoneAmountsEth: () => value,
            maybeError: () => Option.none(),
          }),
      }),
    }),
    SubmittedCreateCampaign: () => {
      if (isWriteLocked(model.transaction)) {
        return { model }
      }
      if (Option.isNone(connectedWriteAccount(model))) {
        return {
          model: setCreateFormError(model, {
            field: 'form',
            message: walletRequiredMessage(model.networkName),
          }),
        }
      }
      return Option.match(model.maybeFactoryInfo, {
        onNone: () => ({
          model: setCreateFormError(model, {
            field: 'form',
            message:
              'Factory data is not ready. Wait for the network read, then retry.',
          }),
          commands: [LoadFactoryInfo()],
        }),
        onSome: info =>
          CreateCampaignValidation.match(
            validateCreateForm(model.createForm, info),
            {
              Invalid: ({ error }) => ({
                model: setCreateFormError(model, error),
              }),
              Valid: ({ intent }) =>
                startTransaction(
                  modifyFields(model, {
                    createForm: form =>
                      modifyFields(form, { maybeError: () => Option.none() }),
                  }),
                  intent,
                ),
            },
          ),
      })
    },
    UpdatedContribution: ({ value }) => ({
      model: modifyFields(model, {
        contributionInput: () => value,
        maybeContributionError: () => Option.none(),
      }),
    }),
    SubmittedContribution: ({ campaign }) =>
      Option.match(selectedDetail(model, campaign), {
        onNone: () => ({ model }),
        onSome: detail => {
          if (isWriteLocked(model.transaction)) {
            return { model }
          }
          if (Option.isNone(connectedWriteAccount(model))) {
            return {
              model: modifyFields(model, {
                maybeContributionError: () =>
                  Option.some({
                    field: 'contribution',
                    message: walletRequiredMessage(model.networkName),
                  }),
              }),
            }
          }
          if (effectiveCampaignStatus(detail)._tag !== 'Funding') {
            return {
              model: modifyFields(model, {
                maybeContributionError: () =>
                  Option.some({
                    field: 'contribution',
                    message: 'This campaign no longer accepts contributions.',
                  }),
              }),
            }
          }
          return Option.match(
            parseContributionAmount(model.contributionInput, detail),
            {
              onNone: () => ({
                model: modifyFields(model, {
                  maybeContributionError: () =>
                    Option.some(contributionError(detail)),
                }),
              }),
              onSome: amount =>
                startTransaction(
                  modifyFields(model, {
                    maybeContributionError: () => Option.none(),
                  }),
                  TransactionIntent.Contribute({ campaign, amount }),
                ),
            },
          )
        },
      }),
    UpdatedEvidence: ({ milestoneId, value }) => ({
      model: writeEvidenceDraft(
        model,
        modifyFields(evidenceDraftFor(model, milestoneId), {
          value: () => value,
          maybeError: () => Option.none(),
        }),
      ),
    }),
    SubmittedDeliver: ({ campaign, milestoneId }) =>
      Option.match(selectedDetail(model, campaign), {
        onNone: () => ({ model }),
        onSome: detail => {
          if (isWriteLocked(model.transaction)) {
            return { model }
          }
          const draft = evidenceDraftFor(model, milestoneId)
          const maybeAccount = connectedWriteAccount(model)
          if (
            Option.isNone(maybeAccount) ||
            !sameAddress(maybeAccount.value, detail.summary.creator)
          ) {
            return {
              model: setEvidenceDraftError(
                model,
                milestoneId,
                'Connect the creator wallet on the configured network to deliver a milestone.',
              ),
            }
          }
          return Option.match(
            EffectArray.findFirst(
              detail.milestones,
              milestone => milestone.id === milestoneId,
            ),
            {
              onNone: () => ({
                model: setEvidenceDraftError(
                  model,
                  milestoneId,
                  'This milestone is not ready for delivery.',
                ),
              }),
              onSome: milestone =>
                milestone.status._tag !== 'Pending' ||
                effectiveCampaignStatus(detail)._tag !== 'Active'
                  ? {
                      model: setEvidenceDraftError(
                        model,
                        milestoneId,
                        'This milestone is not ready for delivery.',
                      ),
                    }
                  : Option.match(parseEvidenceHash(draft.value), {
                      onNone: () => ({
                        model: setEvidenceDraftError(
                          model,
                          milestoneId,
                          'Enter a 0x-prefixed 32-byte evidence hash.',
                        ),
                      }),
                      onSome: evidenceHash =>
                        startTransaction(
                          writeEvidenceDraft(
                            model,
                            modifyFields(draft, {
                              maybeError: () => Option.none(),
                            }),
                          ),
                          TransactionIntent.Deliver({
                            campaign,
                            milestoneId,
                            evidenceHash,
                          }),
                        ),
                    }),
            },
          )
        },
      }),
    ClickedObject: ({ campaign, milestoneId }) =>
      startMilestoneTransaction(
        model,
        TransactionIntent.Object({ campaign, milestoneId }),
        canObject,
      ),
    ClickedRelease: ({ campaign, milestoneId }) =>
      startMilestoneTransaction(
        model,
        TransactionIntent.Release({ campaign, milestoneId }),
        canRelease,
      ),
    ClickedFinalize: ({ campaign }) =>
      startCampaignTransaction(model, TransactionIntent.Finalize({ campaign })),
    ClickedClaimRefund: ({ campaign }) =>
      startCampaignTransaction(
        model,
        TransactionIntent.ClaimRefund({ campaign }),
      ),
    ClickedWithdraw: ({ campaign }) =>
      startCampaignTransaction(model, TransactionIntent.Withdraw({ campaign })),
    CompletedLoadFactoryInfo: ({ info }) => ({
      model: modifyFields(model, {
        maybeFactoryInfo: () => Option.some(info),
      }),
    }),
    FailedLoadFactoryInfo: ({ error }) => ({
      model: setCreateFormError(model, {
        field: 'form',
        message: error.message,
      }),
    }),
    CompletedSubmitTransaction: ({ intent, hash }) => ({
      model: modifyFields(model, {
        transaction: () => TransactionState.Pending({ intent, hash }),
      }),
      commands: [WaitForReceipt({ intent, hash })],
    }),
    FailedSubmitTransaction: ({ intent, error }) => ({
      model: modifyFields(model, {
        transaction: () =>
          error.code === 'USER_REJECTED'
            ? TransactionState.WalletRejected({ intent, error })
            : TransactionState.Failed({ intent, error }),
      }),
    }),
    CompletedWaitForReceipt: ({ intent, receipt }) =>
      TransactionReceipt.match(receipt, {
        Confirmed: ({ hash, blockNumber }) => {
          const refresh = refreshUpdate(model)
          return {
            model: modifyFields(refresh.model, {
              transaction: () =>
                TransactionState.Confirmed({ intent, hash, blockNumber }),
            }),
            commands: refresh.commands ?? [],
          }
        },
        Reverted: ({ hash, blockNumber }) => {
          const refresh = refreshUpdate(model)
          return {
            model: modifyFields(refresh.model, {
              transaction: () =>
                TransactionState.Reverted({ intent, hash, blockNumber }),
            }),
            commands: refresh.commands ?? [],
          }
        },
      }),
    FailedWaitForReceipt: ({ intent, hash, error }) =>
      TransactionState.match(model.transaction, {
        Idle: () => ({ model }),
        Signing: () => ({ model }),
        Pending: current =>
          current.hash === hash
            ? {
                model: modifyFields(model, {
                  transaction: () =>
                    TransactionState.ReceiptUnknown({ intent, hash, error }),
                }),
              }
            : { model },
        ReceiptUnknown: () => ({ model }),
        Confirmed: () => ({ model }),
        Reverted: () => ({ model }),
        WalletRejected: () => ({ model }),
        Failed: () => ({ model }),
      }),
    ClickedRetryReceipt: () =>
      TransactionState.match(model.transaction, {
        Idle: () => ({ model }),
        Signing: () => ({ model }),
        Pending: () => ({ model }),
        ReceiptUnknown: ({ intent, hash }) => ({
          model: modifyFields(model, {
            transaction: () => TransactionState.Pending({ intent, hash }),
          }),
          commands: [WaitForReceipt({ intent, hash })],
        }),
        Confirmed: () => ({ model }),
        Reverted: () => ({ model }),
        WalletRejected: () => ({ model }),
        Failed: () => ({ model }),
      }),
    DismissedTransactionFeedback: () =>
      TransactionState.match(model.transaction, {
        Idle: () => ({ model }),
        Signing: () => ({ model }),
        Pending: () => ({ model }),
        ReceiptUnknown: () => ({ model }),
        Confirmed: () => ({
          model: modifyFields(model, {
            transaction: () => TransactionState.Idle(),
          }),
        }),
        Reverted: () => ({
          model: modifyFields(model, {
            transaction: () => TransactionState.Idle(),
          }),
        }),
        WalletRejected: () => ({
          model: modifyFields(model, {
            transaction: () => TransactionState.Idle(),
          }),
        }),
        Failed: () => ({
          model: modifyFields(model, {
            transaction: () => TransactionState.Idle(),
          }),
        }),
      }),
  })

// INIT

/** Creates the initial root state and starts wallet, factory, and campaign reads. */
export const init = (config: AppConfig): UpdateReturn => ({
  model: {
    networkName: config.networkName,
    expectedChainId: config.chainId,
    factoryAddress: config.factoryAddress,
    deploymentBlock: config.deploymentBlock,
    wallet: WalletState.Disconnected(),
    campaigns: CampaignListState.Loading(),
    maybeSelectedAddress: Option.none(),
    detailRequestId: 0,
    campaignDetail: CampaignDetailState.Idle(),
    createForm: {
      title: '',
      goalEth: '',
      deadline: '',
      challengeWindowDays: '5',
      milestoneAmountsEth: '',
      maybeError: Option.none(),
    },
    contributionInput: '',
    maybeContributionError: Option.none(),
    evidenceDrafts: [],
    transaction: TransactionState.Idle(),
    maybeFactoryInfo: Option.none(),
  },
  commands: [ReadWallet(), LoadCampaigns(), LoadFactoryInfo()],
})

// VIEW

/** Composes the application shell around the ledger or selected campaign. */
export const view = (model: Model, h: HtmlBuilder<Message>): Document => ({
  title: 'Milestone Escrow Ledger',
  body: h.div(
    [h.Class('app-shell')],
    [
      h.div(
        [h.Class('registration-strip'), h.AriaHidden(true)],
        [
          h.span([h.Class('registration-mark')]),
          h.span([h.Class('registration-mark')]),
        ],
      ),
      mastheadView(model, h),
      h.main(
        [h.Class('page-main')],
        [transactionFeedbackView(model, h), applicationView(model, h)],
      ),
      h.footer(
        [h.Class('site-footer print-reveal reveal-5')],
        [
          h.p(
            [],
            [
              'Funds stay in the campaign contract. A receipt confirms every write.',
            ],
          ),
          h.p([], [`Factory ${model.factoryAddress}`]),
        ],
      ),
    ],
  ),
})
