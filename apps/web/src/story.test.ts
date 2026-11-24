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
import { effectiveCampaignStatus } from './domain'
import { init, update } from './main'
import { Message } from './message'
import {
  type ActionError,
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

  test('valid contribution moves from Signing to Pending to WalletRejected', () => {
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
      Command.expectExact(WaitForReceipt),
      model(current => {
        expect(current.transaction._tag).toBe('Pending')
      }),
      Command.resolve(
        WaitForReceipt,
        Message.FailedWaitForReceipt({
          intent: testData.pendingIntent,
          error: rpcFailure,
        }),
      ),
      model(current => {
        expect(current.transaction._tag).toBe('Failed')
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
          LoadCampaignDetail,
          Message.CompletedLoadCampaignDetail({
            address: testData.campaignSummary.address,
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
          LoadCampaignDetail,
          Message.CompletedLoadCampaignDetail({
            address: testData.campaignSummary.address,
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
      message(Message.UpdatedEvidence({ value: 'not-a-hash' })),
      message(
        Message.SubmittedDeliver({
          campaign: testData.campaignSummary.address,
          milestoneId: 0,
        }),
      ),
      Command.expectNone(),
      model(current => {
        expect(current.transaction._tag).toBe('Idle')
        expect(current.maybeEvidenceError._tag).toBe('Some')
      }),
    )
  })

  test('delivery submits the validated evidence hash', () => {
    story(
      update,
      given(testData.creatorModel),
      message(Message.UpdatedEvidence({ value: testData.evidenceHash })),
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
