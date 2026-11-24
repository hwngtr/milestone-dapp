import { Option } from 'effect'
import { Command, given, message, model, story } from 'foldkit/story'
import { modifyFields } from 'foldkit/struct'
import { describe, expect, test } from 'vitest'

import {
  ConnectWallet,
  LoadCampaignDetail,
  LoadCampaigns,
  LoadFactoryInfo,
  SubmitTransaction,
  WaitForReceipt,
} from './commands'
import { effectiveCampaignStatus, isWriteLocked } from './domain'
import { init, update } from './main'
import { Message } from './message'
import {
  type ActionError,
  CampaignDetailState,
  TransactionIntent,
  TransactionReceipt,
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

const futureDeadline = new Date(
  Number((testData.factoryInfo.chainTimestamp + 172_800n) * 1000n),
)
  .toISOString()
  .slice(0, 16)

describe('root update', () => {
  test('init starts wallet, campaign, and factory reads', () => {
    const result = init(testData.config)
    expect(result.model.campaigns._tag).toBe('Loading')
    expect(result.commands?.map(command => command.name)).toEqual([
      'ReadWallet',
      'LoadCampaigns',
      'LoadFactoryInfo',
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
        Message.CompletedConnectWallet({ snapshot: testData.donorSnapshot }),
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

  test('refresh starts a new detail request and accepts only that response', () => {
    story(
      update,
      given(modifyFields(testData.fundingModel, { detailRequestId: () => 4 })),
      message(Message.ClickedRefreshCampaigns()),
      Command.expectExact(
        LoadCampaigns,
        LoadFactoryInfo,
        LoadCampaignDetail({
          campaign: testData.campaignSummary.address,
          requestId: 5,
          maybeAccount: Option.some(testData.donorSnapshot.account),
        }),
      ),
      model(current => {
        expect(current.detailRequestId).toBe(5)
        expect(current.campaigns._tag).toBe('Loading')
      }),
      Command.resolveAllExact(
        [
          LoadCampaigns,
          Message.CompletedLoadCampaigns({
            campaigns: [testData.campaignSummary],
          }),
        ],
        [
          LoadFactoryInfo,
          Message.CompletedLoadFactoryInfo({ info: testData.factoryInfo }),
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
      }),
    )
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
          intent: testData.pendingIntent,
          hash: testData.transactionHash,
        }),
      ),
      Command.expectExact(
        WaitForReceipt({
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
          intent: testData.pendingIntent,
          hash: testData.transactionHash,
        }),
      ),
      model(current => {
        expect(current.transaction._tag).toBe('Pending')
      }),
      Command.resolve(
        WaitForReceipt({
          intent: testData.pendingIntent,
          hash: testData.transactionHash,
        }),
        Message.FailedWaitForReceipt({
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
      message(
        Message.FailedSubmitTransaction({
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

  test('a confirmed receipt refreshes the ledger, factory time, and detail', () => {
    story(
      update,
      given(testData.pendingModel),
      message(
        Message.CompletedWaitForReceipt({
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
            campaigns: [testData.campaignSummary],
          }),
        ],
        [
          LoadFactoryInfo,
          Message.CompletedLoadFactoryInfo({ info: testData.factoryInfo }),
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
            campaigns: [testData.campaignSummary],
          }),
        ],
        [
          LoadFactoryInfo,
          Message.CompletedLoadFactoryInfo({ info: testData.factoryInfo }),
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
})
