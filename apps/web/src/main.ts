import { Array as EffectArray, Equal, Option } from 'effect'
import type { Update } from 'foldkit'
import type { Document, HtmlBuilder } from 'foldkit/html'
import { modifyFields } from 'foldkit/struct'

import { ChainService } from './chain'
import {
  ClearCopyAfterDelay,
  ConnectWallet,
  CopyText,
  HashEvidenceNote,
  LoadCampaignDetail,
  LoadCampaigns,
  LoadFactoryInfo,
  PersistMotion,
  PersistTheme,
  ReadWallet,
  SubmitTransaction,
  SwitchNetwork,
  WaitForReceipt,
} from './commands'
import type { AppConfig } from './config'
import { MountShellEffects } from './craft/tactile'
import {
  canObject,
  canRelease,
  contributionError,
  effectiveCampaignStatus,
  evidenceDraftFor,
  evidenceNoteFor,
  formatDeadlineInput,
  isWriteLocked,
  parseContributionAmount,
  parseEvidenceHash,
  proofStepForDetail,
  sameAddress,
  stepProofId,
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
  CopyFeedback,
  CreateCampaignValidation,
  type CreateForm,
  Model as DomainModel,
  EvidenceDraft,
  EvidenceNoteDraft,
  FactoryInfoState,
  FormError,
  type Milestone,
  TransactionIntent,
  TransactionReceipt,
  TransactionState,
  WalletState,
} from './model'
import { applicationView } from './view'
import { copyableCode } from './view/shared'
import {
  mastheadView,
  shellOverlayNodes,
  transactionFeedbackView,
} from './view/shell'

export const Model = DomainModel
/** Root application state encoded for Foldkit DevTools. */
export type Model = typeof Model.Type

export const Message = DomainMessage
/** Facts accepted by the root reducer. */
export type Message = typeof Message.Type

type CampaignAddress = typeof Address.Type
type UpdateReturn = Update.Return<Model, Message, ChainService>

const EMPTY_CREATE_FORM: CreateForm = {
  title: '',
  goalEth: '',
  deadline: '',
  challengeWindowDays: '5',
  challengeWindowUnit: 'days',
  milestoneAmountsEth: '',
  maybeError: Option.none(),
}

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

const startWalletRead = (model: Model): UpdateReturn => {
  const requestId = model.walletRequestId + 1
  return {
    model: modifyFields(model, { walletRequestId: () => requestId }),
    commands: [ReadWallet({ requestId })],
  }
}

const startCampaignReads = (model: Model): UpdateReturn => {
  const campaignRequestId = model.campaignRequestId + 1
  const factoryInfoRequestId = model.factoryInfoRequestId + 1
  return {
    model: modifyFields(model, {
      campaignRequestId: () => campaignRequestId,
      campaigns: () => CampaignListState.Loading(),
      factoryInfoRequestId: () => factoryInfoRequestId,
      factoryInfo: () => FactoryInfoState.Loading(),
    }),
    commands: [
      LoadCampaigns({ requestId: campaignRequestId }),
      LoadFactoryInfo({ requestId: factoryInfoRequestId }),
    ],
  }
}

const refreshUpdate = (model: Model, forceDetail = false): UpdateReturn => {
  const campaignRead = startCampaignReads(model)
  const detailInFlight = model.campaignDetail._tag === 'Loading'
  return Option.match(campaignRead.model.maybeSelectedAddress, {
    onNone: () => campaignRead,
    onSome: campaign => {
      if (forceDetail || !detailInFlight) {
        const detailLoad = startCampaignDetailLoad(campaignRead.model, campaign)
        return {
          model: detailLoad.model,
          commands: [
            ...(campaignRead.commands ?? []),
            ...(detailLoad.commands ?? []),
          ],
        }
      }
      return campaignRead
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

const writeEvidenceNoteDraft = (
  model: Model,
  draft: EvidenceNoteDraft,
): Model =>
  modifyFields(model, {
    evidenceNoteDrafts: drafts => {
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

const closeCampaignDetail = (model: Model): Model =>
  modifyFields(model, {
    maybeSelectedAddress: () => Option.none(),
    detailRequestId: id => id + 1,
    campaignDetail: () => CampaignDetailState.Idle(),
    displayClockOffsetSec: () => 0,
    maybeHighlightedMilestoneId: () => Option.none(),
    contributionInput: () => '',
    maybeContributionError: () => Option.none(),
    evidenceDrafts: () => [],
    evidenceNoteDrafts: () => [],
  })

const selectCampaign = (model: Model, address: CampaignAddress): UpdateReturn =>
  startCampaignDetailLoad(
    modifyFields(model, {
      maybeSelectedAddress: () => Option.some(address),
      campaignDetail: () => CampaignDetailState.Loading(),
      displayClockOffsetSec: () => 0,
      maybeHighlightedMilestoneId: () => Option.none(),
      contributionInput: () => '',
      maybeContributionError: () => Option.none(),
      evidenceDrafts: () => [],
      evidenceNoteDrafts: () => [],
    }),
    address,
  )

const startTransaction = (
  model: Model,
  intent: TransactionIntent,
): UpdateReturn => {
  const maybeExpectedAccount = connectedWriteAccount(model)
  if (isWriteLocked(model.transaction) || Option.isNone(maybeExpectedAccount)) {
    return { model }
  }
  const expectedAccount = maybeExpectedAccount.value
  const requestId = model.transactionRequestId + 1
  return {
    model: modifyFields(model, {
      transactionRequestId: () => requestId,
      transaction: () => TransactionState.Signing({ intent, expectedAccount }),
    }),
    commands: [
      SubmitTransaction({
        requestId,
        intent,
        expectedAccount,
      }),
    ],
  }
}

const startCampaignTransaction = (
  model: Model,
  intent: TransactionIntent,
): UpdateReturn => startTransaction(model, intent)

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

const isCreateFormLocked = (model: Model): boolean =>
  model.transaction._tag !== 'Idle' &&
  model.transaction.intent._tag === 'CreateCampaign' &&
  isWriteLocked(model.transaction)

const isCurrentWalletRequest = (model: Model, requestId: number): boolean =>
  requestId === model.walletRequestId

const isCurrentTransactionRequest = (
  model: Model,
  requestId: number,
): boolean => requestId === model.transactionRequestId

const canAcceptFactoryInfoResult = (model: Model, requestId: number): boolean =>
  requestId === model.factoryInfoRequestId &&
  model.factoryInfo._tag === 'Loading'

const canAcceptWalletResult = (model: Model, requestId: number): boolean =>
  isCurrentWalletRequest(model, requestId) &&
  model.transaction._tag !== 'Signing'

// UPDATE

/** Applies one root Message and returns the next Model and optional Commands. */
export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    ClickedConnectWallet: () => {
      if (isWriteLocked(model.transaction)) {
        return { model }
      }
      const requestId = model.walletRequestId + 1
      return {
        model: modifyFields(model, {
          walletRequestId: () => requestId,
          wallet: () => WalletState.Connecting(),
        }),
        commands: [ConnectWallet({ requestId })],
      }
    },
    ClickedSwitchNetwork: () => {
      if (isWriteLocked(model.transaction)) {
        return { model }
      }
      const requestId = model.walletRequestId + 1
      return {
        model: modifyFields(model, {
          walletRequestId: () => requestId,
          wallet: () => WalletState.Connecting(),
        }),
        commands: [SwitchNetwork({ requestId })],
      }
    },
    WalletChanged: () =>
      model.transaction._tag !== 'Signing'
        ? startWalletRead(
            modifyFields(model, { wallet: () => WalletState.Connecting() }),
          )
        : { model },
    CompletedReadWallet: ({ requestId, maybeSnapshot }) =>
      canAcceptWalletResult(model, requestId)
        ? applyWalletSnapshot(model, maybeSnapshot, model.expectedChainId)
        : { model },
    FailedReadWallet: ({ requestId, error }) =>
      canAcceptWalletResult(model, requestId)
        ? {
            model: modifyFields(model, {
              wallet: () => WalletState.Failed({ error }),
            }),
          }
        : { model },
    CompletedConnectWallet: ({ requestId, snapshot }) =>
      canAcceptWalletResult(model, requestId)
        ? applyWalletSnapshot(
            model,
            Option.some(snapshot),
            model.expectedChainId,
          )
        : { model },
    FailedConnectWallet: ({ requestId, error }) =>
      canAcceptWalletResult(model, requestId)
        ? {
            model: modifyFields(model, {
              wallet: () => WalletState.Failed({ error }),
            }),
          }
        : { model },
    CompletedSwitchNetwork: ({ requestId, snapshot }) =>
      canAcceptWalletResult(model, requestId)
        ? applyWalletSnapshot(
            model,
            Option.some(snapshot),
            model.expectedChainId,
          )
        : { model },
    FailedSwitchNetwork: ({ requestId, error }) =>
      canAcceptWalletResult(model, requestId)
        ? {
            model: modifyFields(model, {
              wallet: () => WalletState.Failed({ error }),
            }),
          }
        : { model },
    ClickedRefreshCampaigns: () => refreshUpdate(model),
    CompletedLoadCampaigns: ({ requestId, campaigns }) =>
      requestId === model.campaignRequestId
        ? {
            model: modifyFields(model, {
              campaigns: () => CampaignListState.Ready({ campaigns }),
              maybeFocusedCampaignIndex: maybeIndex =>
                EffectArray.isReadonlyArrayEmpty(campaigns)
                  ? Option.none()
                  : Option.map(maybeIndex, index =>
                      Math.min(index, campaigns.length - 1),
                    ),
            }),
          }
        : { model },
    FailedLoadCampaigns: ({ requestId, error }) =>
      requestId === model.campaignRequestId
        ? {
            model: modifyFields(model, {
              campaigns: () => CampaignListState.Failed({ error }),
            }),
          }
        : { model },
    SelectedCampaign: ({ address }) => selectCampaign(model, address),
    ClickedCloseCampaign: () => ({
      model: closeCampaignDetail(model),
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
                  displayClockOffsetSec: () => 0,
                  proofStep: currentStep =>
                    CampaignDetailState.match(model.campaignDetail, {
                      Idle: () => proofStepForDetail(detail),
                      Loading: () => proofStepForDetail(detail),
                      Failed: () => proofStepForDetail(detail),
                      Ready: ({ detail: previousDetail }) =>
                        sameAddress(previousDetail.summary.address, address)
                          ? currentStep
                          : proofStepForDetail(detail),
                    }),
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
    UpdatedCreateTitle: ({ value }) =>
      isCreateFormLocked(model)
        ? { model }
        : {
            model: modifyFields(model, {
              createForm: form =>
                modifyFields(form, {
                  title: () => value,
                  maybeError: () => Option.none(),
                }),
            }),
          },
    UpdatedCreateGoal: ({ value }) =>
      isCreateFormLocked(model)
        ? { model }
        : {
            model: modifyFields(model, {
              createForm: form =>
                modifyFields(form, {
                  goalEth: () => value,
                  maybeError: () => Option.none(),
                }),
            }),
          },
    UpdatedCreateDeadline: ({ value }) =>
      isCreateFormLocked(model)
        ? { model }
        : {
            model: modifyFields(model, {
              createForm: form =>
                modifyFields(form, {
                  deadline: () => value,
                  maybeError: () => Option.none(),
                }),
            }),
          },
    UpdatedCreateChallengeWindow: ({ value }) =>
      isCreateFormLocked(model)
        ? { model }
        : {
            model: modifyFields(model, {
              createForm: form =>
                modifyFields(form, {
                  challengeWindowDays: () => value,
                  maybeError: () => Option.none(),
                }),
            }),
          },
    SelectedChallengeWindowUnit: ({ unit }) =>
      isCreateFormLocked(model)
        ? { model }
        : {
            model: modifyFields(model, {
              createForm: form =>
                modifyFields(form, {
                  challengeWindowUnit: () => unit,
                  maybeError: () => Option.none(),
                }),
            }),
          },
    UpdatedCreateMilestones: ({ value }) =>
      isCreateFormLocked(model)
        ? { model }
        : {
            model: modifyFields(model, {
              createForm: form =>
                modifyFields(form, {
                  milestoneAmountsEth: () => value,
                  maybeError: () => Option.none(),
                }),
            }),
          },
    SubmittedCreateCampaign: () => {
      if (isWriteLocked(model.transaction)) {
        return { model }
      }
      return FactoryInfoState.match(model.factoryInfo, {
        Loading: () => ({ model }),
        Failed: () => ({ model }),
        Ready: ({ info }) => {
          if (Option.isNone(connectedWriteAccount(model))) {
            return {
              model: setCreateFormError(model, {
                field: 'form',
                message: walletRequiredMessage(model.networkName),
              }),
            }
          }
          return CreateCampaignValidation.match(
            validateCreateForm(model.createForm, info),
            {
              Invalid: ({ error }) => ({
                model: setCreateFormError(model, error),
              }),
              Valid: ({ intent }) =>
                startTransaction(
                  modifyFields(model, {
                    createForm: form =>
                      modifyFields(form, {
                        maybeError: () => Option.none(),
                      }),
                  }),
                  intent,
                ),
            },
          )
        },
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
    CompletedLoadFactoryInfo: ({ requestId, info }) =>
      canAcceptFactoryInfoResult(model, requestId)
        ? {
            model: modifyFields(model, {
              factoryInfo: () => FactoryInfoState.Ready({ info }),
            }),
          }
        : { model },
    FailedLoadFactoryInfo: ({ requestId, error }) =>
      canAcceptFactoryInfoResult(model, requestId)
        ? {
            model: modifyFields(model, {
              factoryInfo: () => FactoryInfoState.Failed({ error }),
            }),
          }
        : { model },
    CompletedSubmitTransaction: ({ requestId, intent, hash }) => {
      if (
        !isCurrentTransactionRequest(model, requestId) ||
        model.transaction._tag !== 'Signing' ||
        !Equal.equals(model.transaction.intent, intent)
      ) {
        return { model }
      }
      return {
        model: modifyFields(model, {
          transaction: () => TransactionState.Pending({ intent, hash }),
        }),
        commands: [WaitForReceipt({ requestId, intent, hash })],
      }
    },
    FailedSubmitTransaction: ({ requestId, intent, error }) => {
      if (
        !isCurrentTransactionRequest(model, requestId) ||
        model.transaction._tag !== 'Signing' ||
        !Equal.equals(model.transaction.intent, intent)
      ) {
        return { model }
      }
      if (error.code === 'WALLET_ACCOUNT_CHANGED') {
        return startWalletRead(
          modifyFields(model, {
            wallet: () => WalletState.Connecting(),
            transaction: () => TransactionState.Idle(),
          }),
        )
      }
      return {
        model: modifyFields(model, {
          transaction: () =>
            error.code === 'USER_REJECTED'
              ? TransactionState.WalletRejected({ intent, error })
              : TransactionState.Failed({ intent, error }),
        }),
      }
    },
    CompletedWaitForReceipt: ({ requestId, intent, receipt }) => {
      if (
        !isCurrentTransactionRequest(model, requestId) ||
        model.transaction._tag !== 'Pending' ||
        !Equal.equals(model.transaction.intent, intent) ||
        !Equal.equals(model.transaction.hash, receipt.hash)
      ) {
        return { model }
      }
      return TransactionReceipt.match(receipt, {
        Confirmed: ({ hash, blockNumber }) => {
          const refresh = refreshUpdate(model, true)
          return {
            model: modifyFields(refresh.model, {
              ...(intent._tag === 'CreateCampaign'
                ? { createForm: () => EMPTY_CREATE_FORM }
                : {}),
              transaction: () =>
                TransactionState.Confirmed({ intent, hash, blockNumber }),
            }),
            commands: refresh.commands ?? [],
          }
        },
        Reverted: ({ hash, blockNumber }) => {
          const refresh = refreshUpdate(model, true)
          return {
            model: modifyFields(refresh.model, {
              transaction: () =>
                TransactionState.Reverted({ intent, hash, blockNumber }),
            }),
            commands: refresh.commands ?? [],
          }
        },
      })
    },
    FailedWaitForReceipt: ({ requestId, intent, hash, error }) => {
      if (
        !isCurrentTransactionRequest(model, requestId) ||
        model.transaction._tag !== 'Pending' ||
        !Equal.equals(model.transaction.intent, intent) ||
        !Equal.equals(model.transaction.hash, hash)
      ) {
        return { model }
      }
      return {
        model: modifyFields(model, {
          transaction: () =>
            error.code === 'WALLET_REQUEST_FAILED'
              ? TransactionState.Failed({ intent, error })
              : TransactionState.ReceiptUnknown({ intent, hash, error }),
        }),
      }
    },
    ClickedRetryReceipt: () =>
      TransactionState.match(model.transaction, {
        Idle: () => ({ model }),
        Signing: () => ({ model }),
        Pending: () => ({ model }),
        ReceiptUnknown: ({ intent, hash }) => ({
          model: modifyFields(model, {
            transaction: () => TransactionState.Pending({ intent, hash }),
          }),
          commands: [
            WaitForReceipt({
              requestId: model.transactionRequestId,
              intent,
              hash,
            }),
          ],
        }),
        Confirmed: () => ({ model }),
        Reverted: () => ({ model }),
        WalletRejected: () => ({ model }),
        Failed: () => ({ model }),
      }),
    ClickedCancelTransactionWait: () =>
      TransactionState.match(model.transaction, {
        Idle: () => ({ model }),
        Signing: () => ({
          model: modifyFields(model, {
            transactionRequestId: id => id + 1,
            transaction: () => TransactionState.Idle(),
          }),
        }),
        Pending: () => ({
          model: modifyFields(model, {
            transactionRequestId: id => id + 1,
            transaction: () => TransactionState.Idle(),
          }),
        }),
        ReceiptUnknown: () => ({
          model: modifyFields(model, {
            transactionRequestId: id => id + 1,
            transaction: () => TransactionState.Idle(),
          }),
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
    ToggledTheme: () => {
      const nextTheme = model.theme === 'dark' ? 'paper' : 'dark'
      return {
        model: modifyFields(model, { theme: () => nextTheme }),
        commands: [PersistTheme({ theme: nextTheme })],
      }
    },
    HydratedShellPreferences: ({ theme, motion }) => ({
      model: modifyFields(model, {
        theme: () => theme,
        motion: () => motion,
      }),
    }),
    CompletedPersistTheme: () => ({ model }),
    CycledMotion: () => {
      const nextMotion =
        model.motion === 'auto'
          ? 'full'
          : model.motion === 'full'
            ? 'reduced'
            : 'auto'
      return {
        model: modifyFields(model, { motion: () => nextMotion }),
        commands: [PersistMotion({ motion: nextMotion })],
      }
    },
    CompletedPersistMotion: () => ({ model }),
    ToggledAudio: () => ({
      model: modifyFields(model, { audioEnabled: enabled => !enabled }),
    }),
    ToggledShortcuts: () => ({
      model: modifyFields(model, { shortcutsOpen: open => !open }),
    }),
    ToggledProofDrawer: () => ({
      model: modifyFields(model, { proofDrawerOpen: open => !open }),
    }),
    SelectedProofStep: ({ step }) => ({
      model: modifyFields(model, { proofStep: () => step }),
    }),
    SteppedProof: ({ delta }) => ({
      model: modifyFields(model, {
        proofStep: current => stepProofId(current, delta),
      }),
    }),
    MovedLedgerFocus: ({ delta }) => {
      if (Option.isSome(model.maybeSelectedAddress)) {
        return { model }
      }
      return CampaignListState.match(model.campaigns, {
        Idle: () => ({ model }),
        Loading: () => ({ model }),
        Failed: () => ({ model }),
        Ready: ({ campaigns }) =>
          EffectArray.isReadonlyArrayEmpty(campaigns)
            ? { model }
            : {
                model: modifyFields(model, {
                  maybeFocusedCampaignIndex: maybeCurrent =>
                    Option.some(
                      Option.match(maybeCurrent, {
                        onNone: () => (delta < 0 ? campaigns.length - 1 : 0),
                        onSome: current =>
                          Math.max(
                            0,
                            Math.min(campaigns.length - 1, current + delta),
                          ),
                      }),
                    ),
                }),
              },
      })
    },
    OpenedFocusedCampaign: () => {
      if (Option.isSome(model.maybeSelectedAddress)) {
        return { model }
      }
      return CampaignListState.match(model.campaigns, {
        Idle: () => ({ model }),
        Loading: () => ({ model }),
        Failed: () => ({ model }),
        Ready: ({ campaigns }) =>
          Option.match(
            Option.flatMap(model.maybeFocusedCampaignIndex, index =>
              EffectArray.get(campaigns, index),
            ),
            {
              onNone: () => ({ model }),
              onSome: listing => selectCampaign(model, listing.summary.address),
            },
          ),
      })
    },
    ClosedOverlayOrCampaign: () => {
      if (model.shortcutsOpen) {
        return { model: modifyFields(model, { shortcutsOpen: () => false }) }
      }
      if (model.proofDrawerOpen) {
        return { model: modifyFields(model, { proofDrawerOpen: () => false }) }
      }
      if (Option.isSome(model.maybeSelectedAddress)) {
        return { model: closeCampaignDetail(model) }
      }
      if (Option.isSome(model.maybeFocusedCampaignIndex)) {
        return {
          model: modifyFields(model, {
            maybeFocusedCampaignIndex: () => Option.none(),
          }),
        }
      }
      return { model }
    },
    ClickedCopyValue: ({ targetId, value, label }) => ({
      model: modifyFields(model, { copyFeedback: () => Option.none() }),
      commands: [CopyText({ targetId, value, label })],
    }),
    CompletedCopyValue: ({ targetId, label }) => ({
      model: modifyFields(model, {
        copyFeedback: () =>
          Option.some(CopyFeedback.Succeeded({ targetId, label })),
      }),
      commands: [ClearCopyAfterDelay({ targetId })],
    }),
    FailedCopyValue: ({ targetId, label, error }) => ({
      model: modifyFields(model, {
        copyFeedback: () =>
          Option.some(CopyFeedback.Failed({ targetId, label, error })),
      }),
    }),
    ClearedCopyFeedback: ({ targetId }) => ({
      model: Option.match(model.copyFeedback, {
        onNone: () => model,
        onSome: feedback =>
          feedback.targetId === targetId
            ? modifyFields(model, { copyFeedback: () => Option.none() })
            : model,
      }),
    }),
    AppliedDeadlinePreset: ({ days }) =>
      isCreateFormLocked(model)
        ? { model }
        : FactoryInfoState.match(model.factoryInfo, {
            Loading: () => ({ model }),
            Failed: () => ({ model }),
            Ready: ({ info }) => ({
              model: modifyFields(model, {
                createForm: form =>
                  modifyFields(form, {
                    deadline: () =>
                      formatDeadlineInput(info.chainTimestamp, days),
                    maybeError: () => Option.none(),
                  }),
              }),
            }),
          }),
    UpdatedEvidenceNote: ({ milestoneId, value }) => ({
      model: writeEvidenceNoteDraft(
        model,
        EvidenceNoteDraft.make({ milestoneId, note: value }),
      ),
    }),
    ClickedHashEvidenceNote: ({ milestoneId }) => {
      const note = evidenceNoteFor(model, milestoneId).trim()
      if (note === '') {
        return {
          model: setEvidenceDraftError(
            model,
            milestoneId,
            'Enter an evidence note or IPFS CID before hashing.',
          ),
        }
      }
      return {
        model,
        commands: [HashEvidenceNote({ milestoneId, note })],
      }
    },
    CompletedHashEvidenceNote: ({ milestoneId, hash }) => ({
      model: writeEvidenceDraft(
        model,
        EvidenceDraft.make({
          milestoneId,
          value: hash,
          maybeError: Option.none(),
        }),
      ),
    }),
    TickedDisplayClock: () => ({
      model: modifyFields(model, {
        displayClockOffsetSec: current => Math.min(15, current + 1),
      }),
    }),
    HoveredMilestone: ({ maybeMilestoneId }) => ({
      model: modifyFields(model, {
        maybeHighlightedMilestoneId: () => maybeMilestoneId,
      }),
    }),
    CompletedMountDotGrid: () => ({ model }),
    CompletedMountEscrowStage: () => ({ model }),
    CompletedMountHoldConfirm: () => ({ model }),
    CompletedMountShellEffects: () => ({ model }),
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
    walletRequestId: 1,
    campaigns: CampaignListState.Loading(),
    campaignRequestId: 1,
    factoryInfo: FactoryInfoState.Loading(),
    factoryInfoRequestId: 1,
    maybeSelectedAddress: Option.none(),
    detailRequestId: 0,
    campaignDetail: CampaignDetailState.Idle(),
    createForm: EMPTY_CREATE_FORM,
    contributionInput: '',
    maybeContributionError: Option.none(),
    evidenceDrafts: [],
    transaction: TransactionState.Idle(),
    transactionRequestId: 0,
    theme: 'dark',
    motion: 'auto',
    audioEnabled: true,
    maybeFocusedCampaignIndex: Option.none(),
    shortcutsOpen: false,
    proofDrawerOpen: false,
    proofStep: 'contribute',
    copyFeedback: Option.none(),
    evidenceNoteDrafts: [],
    displayClockOffsetSec: 0,
    maybeHighlightedMilestoneId: Option.none(),
  },
  commands: [
    ReadWallet({ requestId: 1 }),
    LoadCampaigns({ requestId: 1 }),
    LoadFactoryInfo({ requestId: 1 }),
  ],
})

// VIEW

/** Composes the application shell around the ledger or selected campaign. */
export const view = (model: Model, h: HtmlBuilder<Message>): Document => ({
  title: 'Milestone Escrow Ledger',
  body: h.div(
    [
      h.Class('app-shell'),
      h.DataAttribute('theme', model.theme),
      h.DataAttribute('motion', model.motion),
      h.OnMount(MountShellEffects()),
    ],
    [
      mastheadView(model, h),
      h.main(
        [h.Class('page-main')],
        [transactionFeedbackView(model, h), applicationView(model, h)],
      ),
      h.footer(
        [h.Class('site-footer')],
        [
          h.p(
            [],
            [
              'Funds stay in the campaign contract. A receipt confirms every write.',
            ],
          ),
          h.div(
            [h.Class('evidence-line')],
            [
              'Factory ',
              copyableCode(
                'footer-factory',
                model.factoryAddress,
                model.factoryAddress,
                'factory address',
                model,
                h,
              ),
            ],
          ),
        ],
      ),
      ...shellOverlayNodes(model, h),
    ],
  ),
})
