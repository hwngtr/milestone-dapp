import { Effect, Option } from 'effect'
import {
  Command,
  type StorySimulation,
  given,
  message,
  model,
  story,
} from 'foldkit/story'
import { modifyFields } from 'foldkit/struct'
import { afterEach, describe, expect, test, vi } from 'vitest'

import {
  ClearCopyAfterDelay,
  ConnectWallet,
  CopyText,
  HashEvidenceNote,
  LoadCampaignDetail,
  LoadCampaigns,
  LoadFactoryInfo,
  PersistTheme,
  ReadWallet,
  SubmitTransaction,
  WaitForReceipt,
} from './commands'
import {
  challengeWindowElapsedPercent,
  effectiveCampaignStatus,
  formatDeadlineInput,
  formatTimestamp,
  isWriteLocked,
  parseDeadline,
  vaultSplit,
  vetoImpactPreview,
} from './domain'
import {
  type Message as RootMessage,
  type Model as RootModel,
  init,
  update,
} from './main'
import { Message } from './message'
import {
  type ActionError,
  CampaignDetailState,
  CopyFeedback,
  FactoryInfo,
  FactoryInfoState,
  FormError,
  TransactionIntent,
  TransactionReceipt,
  TransactionState,
  WalletState,
} from './model'
import { testData } from './test-fixtures'

const rejection: ActionError = {
  operation: 'submit transaction',
  code: 'USER_REJECTED',
  message: 'The wallet rejected the request.',
  retryable: true,
}

const rpcFailure: ActionError = {
  operation: 'wait for transaction receipt',
  code: 'RPC_UNAVAILABLE',
  message: 'The RPC did not answer.',
  retryable: true,
}

const factoryReadFailure: ActionError = {
  operation: 'read factory info',
  code: 'RPC_UNAVAILABLE',
  message: 'Factory data could not be read.',
  retryable: true,
}

const futureDeadline = new Date(
  Number((testData.factoryInfo.chainTimestamp + 172_800n) * 1000n),
)
  .toISOString()
  .slice(0, 16)

describe('root update', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  test('init starts wallet, campaign, and factory reads', () => {
    const result = init(testData.config)
    expect(result.model.campaigns._tag).toBe('Loading')
    expect(result.model.factoryInfo._tag).toBe('Loading')
    expect(result.model.factoryInfoRequestId).toBe(1)
    expect(result.commands?.map(({ name, args }) => ({ name, args }))).toEqual([
      { name: 'ReadWallet', args: { requestId: 1 } },
      { name: 'LoadCampaigns', args: { requestId: 1 } },
      { name: 'LoadFactoryInfo', args: { requestId: 1 } },
    ])
  })

  test('wallet connection moves through Connecting to Connected', () => {
    story(
      update,
      given(testData.initialModel),
      message(Message.ClickedConnectWallet()),
      Command.expectExact(ConnectWallet),
      model(current => {
        expect(current.wallet._tag).toBe('Connecting')
      }),
      Command.resolve(
        ConnectWallet,
        Message.CompletedConnectWallet({
          requestId: 2,
          snapshot: testData.donorSnapshot,
        }),
      ),
      model(current => {
        expect(current.wallet._tag).toBe('Connected')
      }),
    )
  })

  test('a wallet snapshot on another chain becomes WrongNetwork', () => {
    story(
      update,
      given(testData.initialModel),
      message(
        Message.CompletedReadWallet({
          requestId: 1,
          maybeSnapshot: Option.some({
            account: testData.donorSnapshot.account,
            chainId: 1,
          }),
        }),
      ),
      model(current => {
        expect(current.wallet._tag).toBe('WrongNetwork')
      }),
    )
  })

  test('selecting a campaign increments the detail request ID', () => {
    story(
      update,
      given(testData.connectedModel),
      message(
        Message.SelectedCampaign({ address: testData.campaignSummary.address }),
      ),
      Command.expectExact(
        LoadCampaignDetail({
          campaign: testData.campaignSummary.address,
          requestId: 1,
          maybeAccount: Option.some(testData.donorSnapshot.account),
        }),
      ),
      model(current => {
        expect(current.detailRequestId).toBe(1)
        expect(current.campaignDetail._tag).toBe('Loading')
      }),
      Command.resolve(
        LoadCampaignDetail({
          campaign: testData.campaignSummary.address,
          requestId: 1,
          maybeAccount: Option.some(testData.donorSnapshot.account),
        }),
        Message.CompletedLoadCampaignDetail({
          address: testData.campaignSummary.address,
          requestId: 1,
          detail: testData.fundingDetail,
        }),
      ),
      model(current => {
        expect(current.campaignDetail._tag).toBe('Ready')
      }),
    )
  })

  test('rejects older detail responses and responses for an unselected address', () => {
    story(
      update,
      given(
        modifyFields(testData.connectedModel, {
          maybeSelectedAddress: () =>
            Option.some(testData.campaignSummary.address),
          detailRequestId: () => 2,
          campaignDetail: () => CampaignDetailState.Loading(),
        }),
      ),
      message(
        Message.CompletedLoadCampaignDetail({
          address: testData.campaignSummary.address,
          requestId: 1,
          detail: testData.fundingDetail,
        }),
      ),
      message(
        Message.FailedLoadCampaignDetail({
          address: testData.campaignSummary.address,
          requestId: 1,
          error: rpcFailure,
        }),
      ),
      Command.expectNone(),
      model(current => {
        expect(current.campaignDetail._tag).toBe('Loading')
      }),
    )

    story(
      update,
      given(
        modifyFields(testData.connectedModel, {
          maybeSelectedAddress: () =>
            Option.some(testData.otherCampaignAddress),
          detailRequestId: () => 3,
          campaignDetail: () => CampaignDetailState.Loading(),
        }),
      ),
      message(
        Message.CompletedLoadCampaignDetail({
          address: testData.campaignSummary.address,
          requestId: 3,
          detail: testData.fundingDetail,
        }),
      ),
      Command.expectNone(),
      model(current => {
        expect(current.campaignDetail._tag).toBe('Loading')
      }),
    )
  })

  test('a wallet change starts a new detail request for the new account', () => {
    story(
      update,
      given(testData.fundingModel),
      message(
        Message.CompletedReadWallet({
          requestId: 1,
          maybeSnapshot: Option.some(testData.creatorSnapshot),
        }),
      ),
      Command.expectExact(
        LoadCampaignDetail({
          campaign: testData.campaignSummary.address,
          requestId: 1,
          maybeAccount: Option.some(testData.creatorSnapshot.account),
        }),
      ),
      model(current => {
        expect(current.detailRequestId).toBe(1)
        expect(current.campaignDetail._tag).toBe('Loading')
      }),
      Command.resolve(
        LoadCampaignDetail({
          campaign: testData.campaignSummary.address,
          requestId: 1,
          maybeAccount: Option.some(testData.creatorSnapshot.account),
        }),
        Message.CompletedLoadCampaignDetail({
          address: testData.campaignSummary.address,
          requestId: 1,
          detail: testData.fundingDetail,
        }),
      ),
    )
  })

  test('wallet refresh blocks writes and ignores a stale account snapshot', () => {
    const refundIntent = TransactionIntent.ClaimRefund({
      campaign: testData.campaignSummary.address,
    })
    const dispatchWithoutCommands = (
      current: StorySimulation<RootModel, RootMessage>,
      nextMessage: RootMessage,
    ) => {
      const result = update(current.model, nextMessage)
      expect(result.commands).toBeUndefined()
      return { ...current, model: result.model }
    }

    story(
      update,
      given(testData.failedModel),
      message(Message.WalletChanged()),
      Command.expectExact(ReadWallet({ requestId: 2 })),
      (current: StorySimulation<RootModel, RootMessage>) =>
        dispatchWithoutCommands(
          current,
          Message.ClickedClaimRefund({
            campaign: testData.campaignSummary.address,
          }),
        ),
      model(current => {
        expect(current.wallet._tag).toBe('Connecting')
        expect(current.transaction._tag).toBe('Idle')
      }),
      (current: StorySimulation<RootModel, RootMessage>) =>
        dispatchWithoutCommands(
          current,
          Message.CompletedReadWallet({
            requestId: 1,
            maybeSnapshot: Option.some(testData.donorSnapshot),
          }),
        ),
      model(current => {
        expect(current.wallet._tag).toBe('Connecting')
      }),
      (current: StorySimulation<RootModel, RootMessage>) =>
        dispatchWithoutCommands(
          current,
          Message.ClickedClaimRefund({
            campaign: testData.campaignSummary.address,
          }),
        ),
      Command.resolve(
        ReadWallet({ requestId: 2 }),
        Message.CompletedReadWallet({
          requestId: 2,
          maybeSnapshot: Option.some(testData.creatorSnapshot),
        }),
      ),
      Command.expectExact(
        LoadCampaignDetail({
          campaign: testData.campaignSummary.address,
          requestId: 1,
          maybeAccount: Option.some(testData.creatorSnapshot.account),
        }),
      ),
      Command.resolve(
        LoadCampaignDetail,
        Message.CompletedLoadCampaignDetail({
          address: testData.campaignSummary.address,
          requestId: 1,
          detail: testData.failedDetail,
        }),
      ),
      Command.expectNone(),
      message(
        Message.ClickedClaimRefund({
          campaign: testData.campaignSummary.address,
        }),
      ),
      Command.expectExact(
        SubmitTransaction({
          requestId: 1,
          intent: refundIntent,
          expectedAccount: testData.creatorSnapshot.account,
        }),
      ),
      Command.resolve(
        SubmitTransaction,
        Message.FailedSubmitTransaction({
          requestId: 1,
          intent: refundIntent,
          error: rejection,
        }),
      ),
      model(current => {
        expect(current.wallet._tag).toBe('Connected')
        if (current.wallet._tag === 'Connected') {
          expect(current.wallet.account).toBe(testData.creatorSnapshot.account)
        }
      }),
    )
  })

  test('refresh starts a new detail request and accepts only that response', () => {
    story(
      update,
      given(modifyFields(testData.fundingModel, { detailRequestId: () => 4 })),
      message(Message.ClickedRefreshCampaigns()),
      Command.expectExact(
        LoadCampaigns,
        LoadFactoryInfo({ requestId: 2 }),
        LoadCampaignDetail({
          campaign: testData.campaignSummary.address,
          requestId: 5,
          maybeAccount: Option.some(testData.donorSnapshot.account),
        }),
      ),
      model(current => {
        expect(current.detailRequestId).toBe(5)
        expect(current.campaigns._tag).toBe('Loading')
        expect(current.factoryInfoRequestId).toBe(2)
        expect(current.factoryInfo._tag).toBe('Loading')
      }),
      Command.resolveAllExact(
        [
          LoadCampaigns,
          Message.CompletedLoadCampaigns({
            requestId: 2,
            campaigns: [testData.campaignListing],
          }),
        ],
        [
          LoadFactoryInfo({ requestId: 2 }),
          Message.CompletedLoadFactoryInfo({
            requestId: 2,
            info: testData.factoryInfo,
          }),
        ],
        [
          LoadCampaignDetail({
            campaign: testData.campaignSummary.address,
            requestId: 5,
            maybeAccount: Option.some(testData.donorSnapshot.account),
          }),
          Message.CompletedLoadCampaignDetail({
            address: testData.campaignSummary.address,
            requestId: 5,
            detail: testData.fundingDetail,
          }),
        ],
      ),
      model(current => {
        expect(current.campaignDetail._tag).toBe('Ready')
        expect(current.factoryInfo._tag).toBe('Ready')
      }),
    )
  })

  test('a late factory response cannot replace data from a newer read', () => {
    const refreshedInfo = FactoryInfo.make({
      ...testData.factoryInfo,
      chainTimestamp: testData.factoryInfo.chainTimestamp + 60n,
    })
    const refreshed = update(
      testData.initialModel,
      Message.ClickedRefreshCampaigns(),
    )
    const loadedStale = update(
      refreshed.model,
      Message.CompletedLoadFactoryInfo({
        requestId: 1,
        info: testData.factoryInfo,
      }),
    )
    const loadedRefreshed = update(
      loadedStale.model,
      Message.CompletedLoadFactoryInfo({ requestId: 2, info: refreshedInfo }),
    )
    const duplicate = update(
      loadedRefreshed.model,
      Message.FailedLoadFactoryInfo({
        requestId: 2,
        error: factoryReadFailure,
      }),
    )

    expect(refreshed.model.factoryInfo).toEqual(FactoryInfoState.Loading())
    expect(loadedStale.model.factoryInfo).toEqual(FactoryInfoState.Loading())
    expect(loadedStale.model.factoryInfoRequestId).toBe(2)
    expect(loadedRefreshed.model.factoryInfo).toEqual(
      FactoryInfoState.Ready({ info: refreshedInfo }),
    )
    expect(duplicate.model.factoryInfo).toEqual(
      FactoryInfoState.Ready({ info: refreshedInfo }),
    )
  })

  test('a factory read failure does not replace form validation state', () => {
    const validationError = FormError.make({
      field: 'title',
      message: 'Enter a campaign title.',
    })
    const modelWithValidationError = modifyFields(testData.initialModel, {
      createForm: form =>
        modifyFields(form, {
          maybeError: () => Option.some(validationError),
        }),
    })
    const result = update(
      modelWithValidationError,
      Message.FailedLoadFactoryInfo({
        requestId: 1,
        error: factoryReadFailure,
      }),
    )

    expect(result.model.createForm.maybeError).toEqual(
      Option.some(validationError),
    )
    expect(result.model.factoryInfo).toEqual(
      FactoryInfoState.Failed({ error: factoryReadFailure }),
    )
  })

  test('creation submit and deadline presets wait for ready factory data', () => {
    const modelWithDeadline = modifyFields(testData.initialModel, {
      createForm: form =>
        modifyFields(form, { deadline: () => 'unchanged deadline' }),
    })
    const submitted = update(
      modelWithDeadline,
      Message.SubmittedCreateCampaign(),
    )
    const preset = update(
      submitted.model,
      Message.AppliedDeadlinePreset({ days: 7 }),
    )

    expect(submitted.commands).toBeUndefined()
    expect(preset.commands).toBeUndefined()
    expect(preset.model.createForm.deadline).toBe('unchanged deadline')
    expect(preset.model.createForm.maybeError).toEqual(Option.none())
  })

  test('invalid contribution input shows a field error without a write', () => {
    story(
      update,
      given(testData.fundingModel),
      message(Message.UpdatedContribution({ value: '0' })),
      message(
        Message.SubmittedContribution({
          campaign: testData.campaignSummary.address,
        }),
      ),
      Command.expectNone(),
      model(current => {
        expect(current.transaction._tag).toBe('Idle')
        expect(current.maybeContributionError._tag).toBe('Some')
      }),
    )
  })

  test('receipt uncertainty locks writes and retries the same broadcast', () => {
    story(
      update,
      given(testData.fundingModel),
      message(Message.UpdatedContribution({ value: '1' })),
      message(
        Message.SubmittedContribution({
          campaign: testData.campaignSummary.address,
        }),
      ),
      Command.expectExact(SubmitTransaction),
      model(current => {
        expect(current.transaction._tag).toBe('Signing')
      }),
      Command.resolve(
        SubmitTransaction,
        Message.CompletedSubmitTransaction({
          requestId: 1,
          intent: testData.pendingIntent,
          hash: testData.transactionHash,
        }),
      ),
      Command.expectExact(
        WaitForReceipt({
          requestId: 1,
          intent: testData.pendingIntent,
          hash: testData.transactionHash,
        }),
      ),
      model(current => {
        expect(current.transaction._tag).toBe('Pending')
      }),
      Command.resolve(
        WaitForReceipt,
        Message.FailedWaitForReceipt({
          requestId: 1,
          intent: testData.pendingIntent,
          hash: testData.transactionHash,
          error: rpcFailure,
        }),
      ),
      model(current => {
        expect(current.transaction._tag).toBe('ReceiptUnknown')
        expect(isWriteLocked(current.transaction)).toBe(true)
      }),
      message(
        Message.SubmittedContribution({
          campaign: testData.campaignSummary.address,
        }),
      ),
      Command.expectNone(),
      message(Message.DismissedTransactionFeedback()),
      Command.expectNone(),
      model(current => {
        expect(current.transaction._tag).toBe('ReceiptUnknown')
      }),
      message(Message.ClickedRetryReceipt()),
      Command.expectExact(
        WaitForReceipt({
          requestId: 1,
          intent: testData.pendingIntent,
          hash: testData.transactionHash,
        }),
      ),
      model(current => {
        expect(current.transaction._tag).toBe('Pending')
      }),
      Command.resolve(
        WaitForReceipt({
          requestId: 1,
          intent: testData.pendingIntent,
          hash: testData.transactionHash,
        }),
        Message.FailedWaitForReceipt({
          requestId: 1,
          intent: testData.pendingIntent,
          hash: testData.transactionHash,
          error: rpcFailure,
        }),
      ),
      model(current => {
        expect(current.transaction._tag).toBe('ReceiptUnknown')
      }),
    )
  })

  test('wallet rejection has its own transaction state', () => {
    story(
      update,
      given(testData.fundingModel),
      message(Message.UpdatedContribution({ value: '1' })),
      message(
        Message.SubmittedContribution({
          campaign: testData.campaignSummary.address,
        }),
      ),
      Command.expectExact(SubmitTransaction),
      Command.resolve(
        SubmitTransaction,
        Message.FailedSubmitTransaction({
          requestId: 1,
          intent: testData.pendingIntent,
          error: rejection,
        }),
      ),
      model(current => {
        expect(current.transaction._tag).toBe('WalletRejected')
      }),
    )
  })

  test('a second write is ignored while the first transaction is Signing', () => {
    const entered = update(
      testData.fundingModel,
      Message.UpdatedContribution({ value: '1' }),
    )
    const signing = update(
      entered.model,
      Message.SubmittedContribution({
        campaign: testData.campaignSummary.address,
      }),
    )
    const blocked = update(
      signing.model,
      Message.SubmittedContribution({
        campaign: testData.campaignSummary.address,
      }),
    )
    expect(signing.model.transaction._tag).toBe('Signing')
    expect(blocked.commands).toBeUndefined()

    story(
      update,
      given(signing.model),
      message(
        Message.SubmittedContribution({
          campaign: testData.campaignSummary.address,
        }),
      ),
      Command.expectNone(),
      model(current => {
        expect(current.transaction._tag).toBe('Signing')
      }),
    )
  })

  test('supports setting the challenge window in minutes', () => {
    const deadlineInput = formatDeadlineInput(
      testData.factoryInfo.chainTimestamp,
      1,
    )
    const parsedDeadline = parseDeadline(deadlineInput)
    expect(Option.isSome(parsedDeadline)).toBe(true)
    const expectedDeadline = Option.getOrElse(parsedDeadline, () => 0n)

    story(
      update,
      given(testData.connectedModel),
      message(Message.UpdatedCreateTitle({ value: 'Live Demo Campaign' })),
      message(Message.UpdatedCreateGoal({ value: '2' })),
      message(Message.UpdatedCreateDeadline({ value: deadlineInput })),
      message(Message.SelectedChallengeWindowUnit({ unit: 'minutes' })),
      message(Message.UpdatedCreateChallengeWindow({ value: '2' })),
      message(Message.UpdatedCreateMilestones({ value: '1, 1' })),
      message(Message.SubmittedCreateCampaign()),
      Command.expectExact(SubmitTransaction),
      model(current => {
        expect(current.transaction._tag).toBe('Signing')
        if (
          current.transaction._tag === 'Signing' &&
          current.transaction.intent._tag === 'CreateCampaign'
        ) {
          expect(current.transaction.intent.challengeWindow).toBe(120n)
          expect(current.transaction.intent.deadline).toBe(expectedDeadline)
        }
      }),
      Command.resolve(
        SubmitTransaction,
        Message.CompletedSubmitTransaction({
          requestId: 1,
          intent: TransactionIntent.CreateCampaign({
            title: 'Live Demo Campaign',
            goal: 2_000_000_000_000_000_000n,
            deadline: expectedDeadline,
            challengeWindow: 120n,
            milestoneAmounts: [
              1_000_000_000_000_000_000n,
              1_000_000_000_000_000_000n,
            ],
          }),
          hash: testData.transactionHash,
        }),
      ),
      Command.resolve(
        WaitForReceipt,
        Message.FailedWaitForReceipt({
          requestId: 1,
          intent: TransactionIntent.CreateCampaign({
            title: 'Live Demo Campaign',
            goal: 2_000_000_000_000_000_000n,
            deadline: expectedDeadline,
            challengeWindow: 120n,
            milestoneAmounts: [
              1_000_000_000_000_000_000n,
              1_000_000_000_000_000_000n,
            ],
          }),
          hash: testData.transactionHash,
          error: rpcFailure,
        }),
      ),
    )
  })

  test('a wallet account change during signing invalidates the write and refreshes authorization', () => {
    const refundIntent = TransactionIntent.ClaimRefund({
      campaign: testData.campaignSummary.address,
    })
    const accountChanged: ActionError = {
      operation: 'submit transaction',
      code: 'WALLET_ACCOUNT_CHANGED',
      message:
        'Submit transaction stopped because the wallet account changed. Select the account shown in the app, then retry.',
      retryable: true,
    }
    const submitted = update(
      testData.failedModel,
      Message.ClickedClaimRefund({
        campaign: testData.campaignSummary.address,
      }),
    )

    expect(
      submitted.commands?.map(({ name, args }) => ({ name, args })),
    ).toEqual([
      {
        name: 'SubmitTransaction',
        args: {
          requestId: 1,
          intent: refundIntent,
          expectedAccount: testData.donorSnapshot.account,
        },
      },
    ])
    expect(submitted.model.transaction).toEqual(
      TransactionState.Signing({
        intent: refundIntent,
        expectedAccount: testData.donorSnapshot.account,
      }),
    )

    const walletChanged = update(submitted.model, Message.WalletChanged())
    expect(walletChanged.model).toBe(submitted.model)
    expect(walletChanged.commands).toBeUndefined()

    const failed = update(
      walletChanged.model,
      Message.FailedSubmitTransaction({
        requestId: 1,
        intent: refundIntent,
        error: accountChanged,
      }),
    )
    expect(failed.commands?.map(({ name, args }) => ({ name, args }))).toEqual([
      { name: 'ReadWallet', args: { requestId: 2 } },
    ])
    expect(failed.model.wallet._tag).toBe('Connecting')
    expect(failed.model.transaction._tag).toBe('Idle')

    const recovered = update(
      failed.model,
      Message.CompletedReadWallet({
        requestId: 2,
        maybeSnapshot: Option.some(testData.creatorSnapshot),
      }),
    )
    expect(
      recovered.commands?.map(({ name, args }) => ({ name, args })),
    ).toEqual([
      {
        name: 'LoadCampaignDetail',
        args: {
          campaign: testData.campaignSummary.address,
          requestId: 1,
          maybeAccount: Option.some(testData.creatorSnapshot.account),
        },
      },
    ])
    expect(recovered.model.wallet).toEqual(
      WalletState.Connected(testData.creatorSnapshot),
    )
  })

  test('a confirmed receipt refreshes the ledger, factory time, and detail', () => {
    story(
      update,
      given(testData.pendingModel),
      message(
        Message.CompletedWaitForReceipt({
          requestId: 0,
          intent: testData.pendingIntent,
          receipt: TransactionReceipt.Confirmed({
            hash: testData.transactionHash,
            blockNumber: 42n,
          }),
        }),
      ),
      model(current => {
        expect(current.transaction._tag).toBe('Confirmed')
        expect(current.detailRequestId).toBe(1)
      }),
      Command.resolveAllExact(
        [
          LoadCampaigns,
          Message.CompletedLoadCampaigns({
            requestId: 2,
            campaigns: [testData.campaignListing],
          }),
        ],
        [
          LoadFactoryInfo({ requestId: 2 }),
          Message.CompletedLoadFactoryInfo({
            requestId: 2,
            info: testData.factoryInfo,
          }),
        ],
        [
          LoadCampaignDetail({
            campaign: testData.campaignSummary.address,
            requestId: 1,
            maybeAccount: Option.some(testData.donorSnapshot.account),
          }),
          Message.CompletedLoadCampaignDetail({
            address: testData.campaignSummary.address,
            requestId: 1,
            detail: testData.fundingDetail,
          }),
        ],
      ),
    )
  })

  test('a reverted receipt does not report success', () => {
    story(
      update,
      given(testData.pendingModel),
      message(
        Message.CompletedWaitForReceipt({
          requestId: 0,
          intent: testData.pendingIntent,
          receipt: TransactionReceipt.Reverted({
            hash: testData.transactionHash,
            blockNumber: 43n,
          }),
        }),
      ),
      model(current => {
        expect(current.transaction._tag).toBe('Reverted')
        expect(current.detailRequestId).toBe(1)
      }),
      Command.resolveAllExact(
        [
          LoadCampaigns,
          Message.CompletedLoadCampaigns({
            requestId: 2,
            campaigns: [testData.campaignListing],
          }),
        ],
        [
          LoadFactoryInfo({ requestId: 2 }),
          Message.CompletedLoadFactoryInfo({
            requestId: 2,
            info: testData.factoryInfo,
          }),
        ],
        [
          LoadCampaignDetail({
            campaign: testData.campaignSummary.address,
            requestId: 1,
            maybeAccount: Option.some(testData.donorSnapshot.account),
          }),
          Message.CompletedLoadCampaignDetail({
            address: testData.campaignSummary.address,
            requestId: 1,
            detail: testData.fundingDetail,
          }),
        ],
      ),
    )
  })

  test('delivery rejects a malformed evidence hash', () => {
    story(
      update,
      given(testData.creatorModel),
      message(Message.UpdatedEvidence({ milestoneId: 0, value: 'not-a-hash' })),
      message(
        Message.SubmittedDeliver({
          campaign: testData.campaignSummary.address,
          milestoneId: 0,
        }),
      ),
      Command.expectNone(),
      model(current => {
        expect(current.transaction._tag).toBe('Idle')
        expect(current.evidenceDrafts).toEqual([
          {
            milestoneId: 0,
            value: 'not-a-hash',
            maybeError: Option.some({
              field: 'evidence',
              message: 'Enter a 0x-prefixed 32-byte evidence hash.',
            }),
          },
        ])
      }),
    )
  })

  test('delivery submits the validated evidence hash', () => {
    story(
      update,
      given(testData.creatorModel),
      message(
        Message.UpdatedEvidence({
          milestoneId: 0,
          value: testData.evidenceHash,
        }),
      ),
      message(
        Message.SubmittedDeliver({
          campaign: testData.campaignSummary.address,
          milestoneId: 0,
        }),
      ),
      Command.expectHas(SubmitTransaction),
      model(current => {
        expect(current.transaction._tag).toBe('Signing')
      }),
      Command.resolve(
        SubmitTransaction,
        Message.FailedSubmitTransaction({
          requestId: 1,
          intent: TransactionIntent.Deliver({
            campaign: testData.campaignSummary.address,
            milestoneId: 0,
            evidenceHash: testData.evidenceHash,
          }),
          error: rejection,
        }),
      ),
    )
  })

  test('delivery reads only the submitted milestone evidence draft', () => {
    story(
      update,
      given(testData.creatorModel),
      message(Message.UpdatedEvidence({ milestoneId: 0, value: 'not-a-hash' })),
      message(
        Message.SubmittedDeliver({
          campaign: testData.campaignSummary.address,
          milestoneId: 0,
        }),
      ),
      Command.expectNone(),
      message(
        Message.UpdatedEvidence({
          milestoneId: 2,
          value: testData.secondEvidenceHash,
        }),
      ),
      message(
        Message.SubmittedDeliver({
          campaign: testData.campaignSummary.address,
          milestoneId: 2,
        }),
      ),
      Command.expectHas(SubmitTransaction),
      model(current => {
        expect(current.transaction._tag).toBe('Signing')
        expect(current.evidenceDrafts).toEqual([
          {
            milestoneId: 0,
            value: 'not-a-hash',
            maybeError: Option.some({
              field: 'evidence',
              message: 'Enter a 0x-prefixed 32-byte evidence hash.',
            }),
          },
          {
            milestoneId: 2,
            value: testData.secondEvidenceHash,
            maybeError: Option.none(),
          },
        ])
      }),
      Command.resolve(
        SubmitTransaction,
        Message.FailedSubmitTransaction({
          requestId: 1,
          intent: TransactionIntent.Deliver({
            campaign: testData.campaignSummary.address,
            milestoneId: 2,
            evidenceHash: testData.secondEvidenceHash,
          }),
          error: rejection,
        }),
      ),
    )
  })

  test('canceled campaigns reject object and release during a challenge window', () => {
    story(
      update,
      given(testData.canceledModel),
      message(
        Message.ClickedObject({
          campaign: testData.campaignSummary.address,
          milestoneId: 1,
        }),
      ),
      Command.expectNone(),
      message(
        Message.ClickedRelease({
          campaign: testData.campaignSummary.address,
          milestoneId: 2,
        }),
      ),
      Command.expectNone(),
      model(current => {
        expect(current.transaction._tag).toBe('Idle')
      }),
    )
  })

  test('finalize, refund, and withdraw each submit one intent', () => {
    story(
      update,
      given(
        modifyFields(testData.failedModel, {
          wallet: () =>
            WalletState.Connected({
              account: testData.campaignSummary.creator,
              chainId: testData.config.chainId,
            }),
        }),
      ),
      message(
        Message.ClickedFinalize({
          campaign: testData.campaignSummary.address,
        }),
      ),
      Command.expectHas(SubmitTransaction),
      Command.resolve(
        SubmitTransaction,
        Message.FailedSubmitTransaction({
          requestId: 1,
          intent: TransactionIntent.Finalize({
            campaign: testData.campaignSummary.address,
          }),
          error: rejection,
        }),
      ),
      message(
        Message.ClickedClaimRefund({
          campaign: testData.campaignSummary.address,
        }),
      ),
      Command.expectHas(SubmitTransaction),
      Command.resolve(
        SubmitTransaction,
        Message.FailedSubmitTransaction({
          requestId: 2,
          intent: TransactionIntent.ClaimRefund({
            campaign: testData.campaignSummary.address,
          }),
          error: rejection,
        }),
      ),
      message(
        Message.ClickedWithdraw({
          campaign: testData.campaignSummary.address,
        }),
      ),
      Command.expectHas(SubmitTransaction),
      Command.resolve(
        SubmitTransaction,
        Message.FailedSubmitTransaction({
          requestId: 3,
          intent: TransactionIntent.Withdraw({
            campaign: testData.campaignSummary.address,
          }),
          error: rejection,
        }),
      ),
    )
  })

  test('creation validates milestone amounts against chain time', () => {
    const invalidModel = modifyFields(testData.connectedModel, {
      createForm: form =>
        modifyFields(form, {
          title: () => 'Tool library',
          goalEth: () => '10',
          deadline: () => futureDeadline,
          challengeWindowDays: () => '5',
          milestoneAmountsEth: () => '4, 3, 2',
        }),
    })
    story(
      update,
      given(invalidModel),
      message(Message.SubmittedCreateCampaign()),
      Command.expectNone(),
      model(current => {
        expect(current.transaction._tag).toBe('Idle')
        expect(current.createForm.maybeError._tag).toBe('Some')
      }),
    )
  })

  test('creation submits a validated campaign intent', () => {
    const validModel = modifyFields(testData.connectedModel, {
      createForm: form =>
        modifyFields(form, {
          title: () => 'Tool library',
          goalEth: () => '10',
          deadline: () => futureDeadline,
          challengeWindowDays: () => '5',
          milestoneAmountsEth: () => '4, 3, 3',
        }),
    })
    story(
      update,
      given(validModel),
      message(Message.SubmittedCreateCampaign()),
      Command.expectHas(SubmitTransaction),
      model(current => {
        expect(current.transaction._tag).toBe('Signing')
      }),
      Command.resolve(
        SubmitTransaction,
        Message.FailedSubmitTransaction({
          requestId: 1,
          intent: TransactionIntent.CreateCampaign({
            title: 'Tool library',
            goal: 10_000_000_000_000_000_000n,
            deadline: BigInt(Math.floor(Date.parse(futureDeadline) / 1000)),
            challengeWindow: 432_000n,
            milestoneAmounts: [
              4_000_000_000_000_000_000n,
              3_000_000_000_000_000_000n,
              3_000_000_000_000_000_000n,
            ],
          }),
          error: rejection,
        }),
      ),
    )
  })

  test('deadline status uses the chain timestamp', () => {
    const beforeDeadline = modifyFields(testData.fundingDetail, {
      chainTimestamp: () => testData.campaignSummary.deadline - 1n,
    })
    const atDeadline = modifyFields(testData.fundingDetail, {
      chainTimestamp: () => testData.campaignSummary.deadline,
    })
    expect(effectiveCampaignStatus(beforeDeadline)._tag).toBe('Funding')
    expect(effectiveCampaignStatus(atDeadline)._tag).toBe('Failed')
  })

  test('toggles surface theme and emits PersistTheme', () => {
    story(
      update,
      given(testData.initialModel),
      message(Message.ToggledTheme()),
      Command.expectExact(PersistTheme({ theme: 'paper' })),
      model(current => {
        expect(current.theme).toBe('paper')
      }),
      Command.resolve(
        PersistTheme({ theme: 'paper' }),
        Message.CompletedPersistTheme(),
      ),
      message(Message.ToggledTheme()),
      Command.expectExact(PersistTheme({ theme: 'dark' })),
      model(current => {
        expect(current.theme).toBe('dark')
      }),
      Command.resolve(
        PersistTheme({ theme: 'dark' }),
        Message.CompletedPersistTheme(),
      ),
    )
  })

  test('toggles audio mute state without issuing commands', () => {
    story(
      update,
      given(testData.initialModel),
      message(Message.ToggledAudio()),
      Command.expectNone(),
      model(current => {
        expect(current.audioEnabled).toBe(false)
      }),
      message(Message.ToggledAudio()),
      Command.expectNone(),
      model(current => {
        expect(current.audioEnabled).toBe(true)
      }),
    )
  })

  test('moves ledger focus within bounds, opens focused campaign, and unwinds Escape layers', () => {
    story(
      update,
      given(testData.connectedModel),
      model(current => {
        expect(Option.isNone(current.maybeFocusedCampaignIndex)).toBe(true)
      }),
      message(Message.MovedLedgerFocus({ delta: 5 })),
      Command.expectNone(),
      model(current => {
        expect(current.maybeFocusedCampaignIndex).toEqual(Option.some(0))
      }),
      message(Message.MovedLedgerFocus({ delta: 1 })),
      Command.expectNone(),
      message(Message.OpenedFocusedCampaign()),
      Command.expectExact(
        LoadCampaignDetail({
          campaign: testData.campaignSummary.address,
          requestId: 1,
          maybeAccount: Option.some(testData.donorSnapshot.account),
        }),
      ),
      Command.resolve(
        LoadCampaignDetail({
          campaign: testData.campaignSummary.address,
          requestId: 1,
          maybeAccount: Option.some(testData.donorSnapshot.account),
        }),
        Message.CompletedLoadCampaignDetail({
          address: testData.campaignSummary.address,
          requestId: 1,
          detail: testData.fundingDetail,
        }),
      ),
      message(Message.ToggledProofDrawer()),
      message(Message.ToggledShortcuts()),
      model(current => {
        expect(current.shortcutsOpen).toBe(true)
        expect(current.proofDrawerOpen).toBe(true)
        expect(current.maybeSelectedAddress._tag).toBe('Some')
      }),
      message(Message.ClosedOverlayOrCampaign()),
      Command.expectNone(),
      model(current => {
        expect(current.shortcutsOpen).toBe(false)
        expect(current.proofDrawerOpen).toBe(true)
        expect(current.maybeSelectedAddress._tag).toBe('Some')
      }),
      message(Message.ClosedOverlayOrCampaign()),
      Command.expectNone(),
      model(current => {
        expect(current.proofDrawerOpen).toBe(false)
        expect(current.maybeSelectedAddress._tag).toBe('Some')
      }),
      message(Message.ClosedOverlayOrCampaign()),
      Command.expectNone(),
      model(current => {
        expect(current.maybeSelectedAddress._tag).toBe('None')
      }),
    )
  })

  test('steps the Contract Proof drawer and syncs proofStep from loaded detail', () => {
    const openWindowDetail = modifyFields(testData.activeDetail, {
      milestones: milestones =>
        milestones.map(milestone =>
          milestone.id === 1
            ? modifyFields(milestone, {
                windowEndsAt: () => testData.factoryInfo.chainTimestamp + 100n,
              })
            : milestone,
        ),
    })

    story(
      update,
      given(
        modifyFields(testData.connectedModel, {
          maybeSelectedAddress: () =>
            Option.some(testData.campaignSummary.address),
          detailRequestId: () => 1,
          campaignDetail: () => CampaignDetailState.Loading(),
        }),
      ),
      message(
        Message.CompletedLoadCampaignDetail({
          address: testData.campaignSummary.address,
          requestId: 1,
          detail: openWindowDetail,
        }),
      ),
      Command.expectNone(),
      model(current => {
        expect(current.proofStep).toBe('object')
      }),
      message(Message.ToggledProofDrawer()),
      message(Message.SteppedProof({ delta: 1 })),
      model(current => {
        expect(current.proofDrawerOpen).toBe(true)
        expect(current.proofStep).toBe('release')
      }),
      message(
        Message.CompletedLoadCampaignDetail({
          address: testData.campaignSummary.address,
          requestId: 1,
          detail: openWindowDetail,
        }),
      ),
      Command.expectNone(),
      model(current => {
        expect(current.proofStep).toBe('release')
      }),
      message(Message.SteppedProof({ delta: 10 })),
      model(current => {
        expect(current.proofStep).toBe('payout')
      }),
      message(Message.SteppedProof({ delta: -10 })),
      model(current => {
        expect(current.proofStep).toBe('contribute')
      }),
    )
  })

  test('applies chain-time deadline preset and clears prior form error', () => {
    const erroredModel = modifyFields(testData.connectedModel, {
      createForm: form =>
        modifyFields(form, {
          maybeError: () =>
            Option.some({
              field: 'deadline' as const,
              message: 'Select a deadline after the chain time.',
            }),
        }),
    })

    story(
      update,
      given(erroredModel),
      message(Message.AppliedDeadlinePreset({ days: 7 })),
      Command.expectNone(),
      model(current => {
        expect(current.createForm.deadline).toBe(
          formatDeadlineInput(testData.factoryInfo.chainTimestamp, 7),
        )
        expect(current.createForm.maybeError._tag).toBe('None')
      }),
    )
  })

  test('validates empty evidence notes and hashes non-empty notes via ChainService', () => {
    story(
      update,
      given(testData.creatorModel),
      message(Message.ClickedHashEvidenceNote({ milestoneId: 0 })),
      Command.expectNone(),
      model(current => {
        expect(current.evidenceDrafts).toHaveLength(1)
        expect(current.evidenceDrafts[0]?.maybeError._tag).toBe('Some')
      }),
      message(
        Message.UpdatedEvidenceNote({
          milestoneId: 0,
          value:
            'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi',
        }),
      ),
      message(Message.ClickedHashEvidenceNote({ milestoneId: 0 })),
      Command.expectExact(
        HashEvidenceNote({
          milestoneId: 0,
          note: 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi',
        }),
      ),
      Command.resolve(
        HashEvidenceNote({
          milestoneId: 0,
          note: 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi',
        }),
        Message.CompletedHashEvidenceNote({
          milestoneId: 0,
          hash: testData.evidenceHash,
        }),
      ),
      model(current => {
        const draft = current.evidenceDrafts.find(
          item => item.milestoneId === 0,
        )
        expect(draft?.value).toBe(testData.evidenceHash)
        expect(draft?.maybeError._tag).toBe('None')
      }),
    )
  })

  test('copies a value and expires matching copy feedback after delay', () => {
    story(
      update,
      given(testData.initialModel),
      message(
        Message.ClickedCopyValue({
          targetId: 'footer-factory',
          value: testData.config.factoryAddress,
          label: 'factory address',
        }),
      ),
      Command.expectExact(
        CopyText({
          targetId: 'footer-factory',
          value: testData.config.factoryAddress,
          label: 'factory address',
        }),
      ),
      Command.resolve(
        CopyText({
          targetId: 'footer-factory',
          value: testData.config.factoryAddress,
          label: 'factory address',
        }),
        Message.CompletedCopyValue({
          targetId: 'footer-factory',
          label: 'factory address',
        }),
      ),
      Command.expectExact(ClearCopyAfterDelay({ targetId: 'footer-factory' })),
      model(current => {
        expect(current.copyFeedback).toEqual(
          Option.some(
            CopyFeedback.Succeeded({
              targetId: 'footer-factory',
              label: 'factory address',
            }),
          ),
        )
      }),
      Command.resolve(
        ClearCopyAfterDelay({ targetId: 'footer-factory' }),
        Message.ClearedCopyFeedback({ targetId: 'footer-factory' }),
      ),
      model(current => {
        expect(current.copyFeedback._tag).toBe('None')
      }),
    )

    story(
      update,
      given(
        modifyFields(testData.initialModel, {
          copyFeedback: () =>
            Option.some(
              CopyFeedback.Succeeded({
                targetId: 'footer-factory',
                label: 'factory address',
              }),
            ),
        }),
      ),
      message(Message.ClearedCopyFeedback({ targetId: 'other-target' })),
      Command.expectNone(),
      model(current => {
        expect(current.copyFeedback._tag).toBe('Some')
      }),
    )
  })

  test('resets createForm after confirmed campaign creation and preserves it on revert', () => {
    const createIntent = TransactionIntent.CreateCampaign({
      title: 'Tool library',
      goal: 10_000_000_000_000_000_000n,
      deadline: BigInt(Math.floor(Date.parse(futureDeadline) / 1000)),
      challengeWindow: 604_800n,
      milestoneAmounts: [
        4_000_000_000_000_000_000n,
        3_000_000_000_000_000_000n,
        3_000_000_000_000_000_000n,
      ],
    })

    const pendingCreateModel = modifyFields(testData.connectedModel, {
      createForm: () => ({
        title: 'Tool library',
        goalEth: '10',
        deadline: futureDeadline,
        challengeWindowDays: '7',
        challengeWindowUnit: 'days',
        milestoneAmountsEth: '4, 3, 3',
        maybeError: Option.none(),
      }),
      transaction: () =>
        TransactionState.Pending({
          intent: createIntent,
          hash: testData.transactionHash,
        }),
    })

    story(
      update,
      given(pendingCreateModel),
      message(
        Message.CompletedWaitForReceipt({
          requestId: 0,
          intent: createIntent,
          receipt: TransactionReceipt.Confirmed({
            hash: testData.transactionHash,
            blockNumber: 12n,
          }),
        }),
      ),
      Command.resolveAllExact(
        [
          LoadCampaigns,
          Message.CompletedLoadCampaigns({
            requestId: 2,
            campaigns: [testData.campaignListing],
          }),
        ],
        [
          LoadFactoryInfo({ requestId: 2 }),
          Message.CompletedLoadFactoryInfo({
            requestId: 2,
            info: testData.factoryInfo,
          }),
        ],
      ),
      model(current => {
        expect(current.transaction._tag).toBe('Confirmed')
        expect(current.createForm).toEqual({
          title: '',
          goalEth: '',
          deadline: '',
          challengeWindowDays: '5',
          challengeWindowUnit: 'days',
          milestoneAmountsEth: '',
          maybeError: Option.none(),
        })
      }),
    )

    story(
      update,
      given(pendingCreateModel),
      message(
        Message.CompletedWaitForReceipt({
          requestId: 0,
          intent: createIntent,
          receipt: TransactionReceipt.Reverted({
            hash: testData.transactionHash,
            blockNumber: 13n,
          }),
        }),
      ),
      Command.resolveAllExact(
        [
          LoadCampaigns,
          Message.CompletedLoadCampaigns({
            requestId: 2,
            campaigns: [testData.campaignListing],
          }),
        ],
        [
          LoadFactoryInfo({ requestId: 2 }),
          Message.CompletedLoadFactoryInfo({
            requestId: 2,
            info: testData.factoryInfo,
          }),
        ],
      ),
      model(current => {
        expect(current.transaction._tag).toBe('Reverted')
        expect(current.createForm.title).toBe('Tool library')
        expect(current.createForm.goalEth).toBe('10')
        expect(current.createForm.deadline).toBe(futureDeadline)
        expect(current.createForm.challengeWindowDays).toBe('7')
        expect(current.createForm.milestoneAmountsEth).toBe('4, 3, 3')
      }),
    )
  })

  test('campaign list accepts only the latest request generation', () => {
    const refresh = update(
      testData.connectedModel,
      Message.ClickedRefreshCampaigns(),
    )
    const stale = update(
      refresh.model,
      Message.CompletedLoadCampaigns({
        requestId: 1,
        campaigns: [],
      }),
    )
    const current = update(
      refresh.model,
      Message.CompletedLoadCampaigns({
        requestId: 2,
        campaigns: [testData.campaignListing],
      }),
    )

    expect(stale.model.campaigns._tag).toBe('Loading')
    expect(current.model.campaigns._tag).toBe('Ready')
  })

  test('transaction completions must match the current request and intent', () => {
    const entered = update(
      testData.fundingModel,
      Message.UpdatedContribution({ value: '1' }),
    )
    const signing = update(
      entered.model,
      Message.SubmittedContribution({
        campaign: testData.campaignSummary.address,
      }),
    )
    const stale = update(
      signing.model,
      Message.CompletedSubmitTransaction({
        requestId: 0,
        intent: testData.pendingIntent,
        hash: testData.transactionHash,
      }),
    )
    const wrongIntent = update(
      signing.model,
      Message.CompletedSubmitTransaction({
        requestId: 1,
        intent: TransactionIntent.Finalize({
          campaign: testData.campaignSummary.address,
        }),
        hash: testData.transactionHash,
      }),
    )

    expect(stale.model).toBe(signing.model)
    expect(stale.commands).toBeUndefined()
    expect(wrongIntent.model).toBe(signing.model)
    expect(wrongIntent.commands).toBeUndefined()
  })

  test('clipboard absence and rejection return typed failures', async () => {
    const args = {
      targetId: 'footer-factory',
      value: testData.config.factoryAddress,
      label: 'factory address',
    }
    vi.stubGlobal('navigator', {})
    const unavailable = await Effect.runPromise(CopyText(args).effect)
    expect(unavailable).toMatchObject({
      _tag: 'FailedCopyValue',
      error: { code: 'CLIPBOARD_UNAVAILABLE' },
    })

    vi.stubGlobal('navigator', {
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error('Denied')) },
    })
    const rejected = await Effect.runPromise(CopyText(args).effect)
    expect(rejected).toMatchObject({
      _tag: 'FailedCopyValue',
      error: { code: 'CLIPBOARD_WRITE_FAILED' },
    })
  })

  test('creation locks form edits until the submitted transaction completes', () => {
    const validModel = modifyFields(testData.connectedModel, {
      createForm: form =>
        modifyFields(form, {
          title: () => 'Tool library',
          goalEth: () => '10',
          deadline: () => futureDeadline,
          milestoneAmountsEth: () => '4, 3, 3',
        }),
    })
    const signing = update(validModel, Message.SubmittedCreateCampaign())
    const edited = update(
      signing.model,
      Message.UpdatedCreateTitle({ value: 'New title' }),
    )
    const preset = update(
      signing.model,
      Message.AppliedDeadlinePreset({ days: 30 }),
    )

    expect(signing.model.transaction._tag).toBe('Signing')
    expect(edited.model.createForm.title).toBe('Tool library')
    expect(preset.model.createForm.deadline).toBe(futureDeadline)
  })

  test('refresh coalesces detail reads and accepts the original slow response', () => {
    const selected = update(
      testData.fundingModel,
      Message.SelectedCampaign({ address: testData.campaignSummary.address }),
    )
    const refresh = update(selected.model, Message.ClickedRefreshCampaigns())
    const completed = update(
      refresh.model,
      Message.CompletedLoadCampaignDetail({
        address: testData.campaignSummary.address,
        requestId: 1,
        detail: testData.fundingDetail,
      }),
    )

    expect(selected.model.detailRequestId).toBe(1)
    expect(
      refresh.commands?.some(command => command.name === 'LoadCampaignDetail'),
    ).toBe(false)
    expect(refresh.model.campaignDetail._tag).toBe('Loading')
    expect(completed.model.campaignDetail._tag).toBe('Ready')
  })

  test('display clock ticks up to 15s cap and resets on fresh detail load', () => {
    let current = testData.fundingModel
    for (let i = 0; i < 20; i += 1) {
      current = update(current, Message.TickedDisplayClock()).model
    }
    expect(current.displayClockOffsetSec).toBe(15)

    const reloaded = update(
      current,
      Message.CompletedLoadCampaignDetail({
        address: testData.campaignSummary.address,
        requestId: current.detailRequestId,
        detail: testData.fundingDetail,
      }),
    )
    expect(reloaded.model.displayClockOffsetSec).toBe(0)
  })

  test('hovering a milestone updates maybeHighlightedMilestoneId and clears on leave', () => {
    const hovered = update(
      testData.fundingModel,
      Message.HoveredMilestone({ maybeMilestoneId: Option.some(1) }),
    )
    expect(hovered.model.maybeHighlightedMilestoneId).toEqual(Option.some(1))

    const cleared = update(
      hovered.model,
      Message.HoveredMilestone({ maybeMilestoneId: Option.none() }),
    )
    expect(cleared.model.maybeHighlightedMilestoneId).toEqual(Option.none())
  })

  test('vetoImpactPreview computes post-objection share and veto trigger', () => {
    const milestone = testData.activeDetail.milestones[1]
    if (milestone === undefined) {
      throw new Error('Expected active challenge-window milestone fixture')
    }
    const maybePreview = vetoImpactPreview(testData.activeDetail, milestone)
    expect(Option.isSome(maybePreview)).toBe(true)
    if (Option.isSome(maybePreview)) {
      const projectedWeight =
        milestone.objectionWeight + testData.activeDetail.donorContribution
      expect(maybePreview.value.donorWeight).toBe(
        testData.activeDetail.donorContribution,
      )
      expect(maybePreview.value.triggersVeto).toBe(
        projectedWeight >= milestone.quorum,
      )
    }
  })

  test('challengeWindowElapsedPercent clamps elapsed fraction between 0 and 100', () => {
    const milestone = testData.activeDetail.milestones[1]
    if (milestone === undefined) {
      throw new Error('Expected active challenge-window milestone fixture')
    }
    const midNow =
      milestone.deliveredAt + testData.activeDetail.challengeWindow / 2n
    expect(challengeWindowElapsedPercent(milestone, midNow)).toBe(50)
    expect(
      challengeWindowElapsedPercent(milestone, milestone.windowEndsAt + 100n),
    ).toBe(100)
  })

  test('vaultSplit partitions contract funds without double-counting', () => {
    const split = vaultSplit(testData.activeDetail)
    expect(split.totalEthWei).toBe(
      split.inEscrowWei +
        split.creatorCreditWei +
        split.refundableWei +
        split.lockedDepositWei,
    )
    expect(split.totalEthWei).toBeGreaterThan(0n)
  })

  test('vaultSplit does not double-count frozen creator credit in canceled campaigns', () => {
    const canceledWithCredit = modifyFields(testData.canceledDetail, {
      creatorWithdrawableAmount: () => 4_000_000_000_000_000_000n,
    })
    const split = vaultSplit(canceledWithCredit)
    expect(split.creatorCreditWei).toBe(0n)
    expect(split.refundableWei).toBe(canceledWithCredit.totalRaised)
    expect(split.lockedDepositWei).toBe(canceledWithCredit.lockedDeposit)
    expect(split.totalEthWei).toBe(10_100_000_000_000_000_000n)
  })

  test('canceling a stuck signing transaction unlocks writes and ignores late completions', () => {
    const validModel = modifyFields(testData.connectedModel, {
      createForm: form =>
        modifyFields(form, {
          title: () => 'Tool library',
          goalEth: () => '10',
          deadline: () => futureDeadline,
          milestoneAmountsEth: () => '4, 3, 3',
        }),
    })
    const signing = update(validModel, Message.SubmittedCreateCampaign())
    expect(signing.model.transaction._tag).toBe('Signing')

    const canceled = update(
      signing.model,
      Message.ClickedCancelTransactionWait(),
    )
    expect(canceled.model.transaction._tag).toBe('Idle')
    expect(canceled.model.transactionRequestId).toBe(
      signing.model.transactionRequestId + 1,
    )

    if (signing.model.transaction._tag !== 'Signing') {
      throw new Error('Expected Signing transaction state')
    }
    const staleReply = update(
      canceled.model,
      Message.CompletedSubmitTransaction({
        requestId: signing.model.transactionRequestId,
        intent: signing.model.transaction.intent,
        hash: testData.transactionHash,
      }),
    )
    expect(staleReply.model.transaction._tag).toBe('Idle')
  })

  test('stale-nonce receipt failure unlocks writes with Failed state', () => {
    const failed = update(
      testData.pendingModel,
      Message.FailedWaitForReceipt({
        requestId: testData.pendingModel.transactionRequestId,
        intent: testData.pendingIntent,
        hash: testData.transactionHash,
        error: {
          operation: 'wait for transaction receipt',
          code: 'WALLET_REQUEST_FAILED',
          message:
            'MetaMask submitted nonce #3, but local Anvil expects nonce #0.',
          retryable: true,
        },
      }),
    )
    expect(failed.model.transaction._tag).toBe('Failed')
    expect(isWriteLocked(failed.model.transaction)).toBe(false)
  })

  test('formatTimestamp formats dates in DD/MM/YYYY HH:mm', () => {
    const sample = BigInt(
      Math.floor(new Date(2026, 11, 2, 18, 5).getTime() / 1_000),
    )
    expect(formatTimestamp(sample)).toBe('02/12/2026 18:05')
  })

  test('parseDeadline parses DD/MM/YYYY HH:mm and rejects invalid calendar dates', () => {
    const expected = BigInt(
      Math.floor(new Date(2026, 11, 15, 14, 30).getTime() / 1_000),
    )
    expect(parseDeadline('15/12/2026 14:30')).toEqual(Option.some(expected))
    expect(parseDeadline('31/02/2026 14:30')).toEqual(Option.none())
  })
})
