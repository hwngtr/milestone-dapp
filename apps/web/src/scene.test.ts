import { Option } from 'effect'
import {
  Command,
  all,
  click,
  expect,
  first,
  given,
  label,
  nth,
  role,
  scene,
  selector,
  text,
  type,
} from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, test } from 'vitest'

import {
  ConnectWallet,
  LoadCampaignDetail,
  SubmitTransaction,
  SwitchNetwork,
  WaitForReceipt,
} from './commands'
import { update, view } from './main'
import { Message } from './message'
import {
  type ActionError,
  CampaignDetailState,
  CampaignListState,
  TransactionIntent,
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

const receiptFailure: ActionError = {
  operation: 'wait for transaction receipt',
  code: 'RECEIPT_PENDING',
  message: 'The receipt is not available yet.',
  retryable: true,
}

const futureDeadline = new Date(
  Number((testData.factoryInfo.chainTimestamp + 172_800n) * 1000n),
)
  .toISOString()
  .slice(0, 16)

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

const objectModel = modifyFields(testData.connectedModel, {
  maybeSelectedAddress: () => Option.some(testData.campaignSummary.address),
  campaignDetail: () => CampaignDetailState.Ready({ detail: openWindowDetail }),
})

const withdrawModel = modifyFields(testData.creatorModel, {
  campaignDetail: () =>
    CampaignDetailState.Ready({
      detail: modifyFields(testData.activeDetail, {
        creatorWithdrawableAmount: () => 1_000_000_000_000_000_000n,
      }),
    }),
})

const finalizeModel = modifyFields(testData.fundingModel, {
  campaignDetail: () =>
    CampaignDetailState.Ready({
      detail: modifyFields(testData.fundingDetail, {
        chainTimestamp: () => testData.campaignSummary.deadline,
      }),
    }),
})

describe('application view', () => {
  test('renders the ledger shell, wallet action, and creation form', () => {
    scene(
      { update, view },
      given(testData.initialModel),
      expect(text('MILESTONE')).toExist(),
      expect(role('button', { name: 'Connect wallet' })).toExist(),
      expect(label('Title')).toExist(),
      expect(label('Goal in ETH')).toExist(),
      expect(text('Campaign ledger')).toExist(),
    )
  })

  test('connects a wallet through the rendered control', () => {
    scene(
      { update, view },
      given(testData.initialModel),
      click(role('button', { name: 'Connect wallet' })),
      expect(text('Connecting wallet…')).toExist(),
      Command.resolve(
        ConnectWallet,
        Message.CompletedConnectWallet({ snapshot: testData.donorSnapshot }),
      ),
      expect(text('Connected')).toExist(),
    )
  })

  test('shows the wrong-network state and switches networks', () => {
    scene(
      { update, view },
      given(
        modifyFields(testData.connectedModel, {
          wallet: () =>
            WalletState.WrongNetwork({
              account: testData.donorSnapshot.account,
              chainId: 1,
              expectedChainId: testData.config.chainId,
            }),
        }),
      ),
      expect(text('Wrong network 1')).toExist(),
      expect(role('button', { name: 'Switch network' })).toExist(),
      click(role('button', { name: 'Switch network' })),
      Command.resolve(
        SwitchNetwork,
        Message.CompletedSwitchNetwork({ snapshot: testData.donorSnapshot }),
      ),
      expect(text('Connected')).toExist(),
    )
  })

  test('opens a campaign and loads its detail', () => {
    scene(
      { update, view },
      given(testData.connectedModel),
      click(
        role('button', {
          name: 'Open campaign Neighborhood tool library',
        }),
      ),
      Command.resolve(
        LoadCampaignDetail,
        Message.CompletedLoadCampaignDetail({
          address: testData.campaignSummary.address,
          requestId: 1,
          detail: testData.fundingDetail,
        }),
      ),
      expect(text('Neighborhood tool library')).toExist(),
      expect(label('Contribution in ETH')).toExist(),
      expect(text('Milestone ledger')).toExist(),
    )
  })

  test('submits a contribution and recovers from an unknown receipt', () => {
    scene(
      { update, view },
      given(testData.fundingModel),
      type(label('Contribution in ETH'), '1'),
      click(role('button', { name: 'Contribute' })),
      expect(text('Signing')).toExist(),
      Command.resolve(
        SubmitTransaction,
        Message.CompletedSubmitTransaction({
          intent: testData.pendingIntent,
          hash: testData.transactionHash,
        }),
      ),
      expect(text('Pending')).toExist(),
      Command.resolve(
        WaitForReceipt,
        Message.FailedWaitForReceipt({
          intent: testData.pendingIntent,
          hash: testData.transactionHash,
          error: receiptFailure,
        }),
      ),
      expect(text('Receipt unknown')).toExist(),
      expect(text(testData.transactionHash)).toExist(),
      expect(role('button', { name: 'Retry receipt' })).toExist(),
      expect(role('button', { name: 'Contribute' })).toBeDisabled(),
      click(role('button', { name: 'Retry receipt' })),
      Command.expectExact(
        WaitForReceipt({
          intent: testData.pendingIntent,
          hash: testData.transactionHash,
        }),
      ),
      expect(text('Pending')).toExist(),
      Command.resolve(
        WaitForReceipt({
          intent: testData.pendingIntent,
          hash: testData.transactionHash,
        }),
        Message.FailedWaitForReceipt({
          intent: testData.pendingIntent,
          hash: testData.transactionHash,
          error: receiptFailure,
        }),
      ),
      expect(text('Receipt unknown')).toExist(),
    )
  })

  test('disables contribution while a transaction is pending', () => {
    scene(
      { update, view },
      given(testData.pendingModel),
      expect(role('button', { name: 'Contribute' })).toBeDisabled(),
      expect(text('Pending')).toExist(),
    )
  })

  test('delivers a milestone with an evidence hash', () => {
    scene(
      { update, view },
      given(testData.creatorModel),
      type(label('Evidence hash for milestone 1'), testData.evidenceHash),
      click(first(all.role('button', { name: 'Deliver with evidence hash' }))),
      expect(text('Signing')).toExist(),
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
      expect(text('Wallet rejected')).toExist(),
    )
  })

  test('keeps evidence values and errors scoped to each milestone', () => {
    scene(
      { update, view },
      given(testData.creatorModel),
      type(label('Evidence hash for milestone 1'), 'not-a-hash'),
      type(label('Evidence hash for milestone 3'), testData.secondEvidenceHash),
      expect(label('Evidence hash for milestone 1')).toHaveValue('not-a-hash'),
      expect(label('Evidence hash for milestone 3')).toHaveValue(
        testData.secondEvidenceHash,
      ),
      click(first(all.role('button', { name: 'Deliver with evidence hash' }))),
      expect(text('Enter a 0x-prefixed 32-byte evidence hash.')).toExist(),
      expect(label('Evidence hash for milestone 3')).toHaveValue(
        testData.secondEvidenceHash,
      ),
      click(nth(all.role('button', { name: 'Deliver with evidence hash' }), 1)),
      expect(text('Signing')).toExist(),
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
      expect(text('Wallet rejected')).toExist(),
    )
  })

  test('offers release after the challenge window closes', () => {
    scene(
      { update, view },
      given(testData.creatorModel),
      expect(role('button', { name: 'Release' })).toExist(),
      click(role('button', { name: 'Release' })),
      Command.resolve(
        SubmitTransaction,
        Message.FailedSubmitTransaction({
          intent: TransactionIntent.Release({
            campaign: testData.campaignSummary.address,
            milestoneId: 1,
          }),
          error: rejection,
        }),
      ),
    )
  })

  test('offers a refund on a failed campaign', () => {
    scene(
      { update, view },
      given(testData.failedModel),
      expect(role('button', { name: 'Claim refund' })).toExist(),
      click(role('button', { name: 'Claim refund' })),
      Command.resolve(
        SubmitTransaction,
        Message.FailedSubmitTransaction({
          intent: TransactionIntent.ClaimRefund({
            campaign: testData.campaignSummary.address,
          }),
          error: rejection,
        }),
      ),
    )
  })

  test('creates a campaign from the rendered form', () => {
    scene(
      { update, view },
      given(testData.connectedModel),
      type(label('Title'), 'Tool library'),
      type(label('Goal in ETH'), '10'),
      type(label('Deadline'), futureDeadline),
      type(label('Challenge window in days'), '5'),
      type(label('Milestone amounts in ETH'), '4, 3, 3'),
      click(role('button', { name: 'Create campaign' })),
      expect(text('Signing')).toExist(),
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
      expect(text('Wallet rejected')).toExist(),
    )
  })

  test('objects to a milestone while its challenge window is open', () => {
    scene(
      { update, view },
      given(objectModel),
      expect(role('button', { name: 'Object' })).toExist(),
      click(role('button', { name: 'Object' })),
      Command.resolve(
        SubmitTransaction,
        Message.FailedSubmitTransaction({
          intent: TransactionIntent.Object({
            campaign: testData.campaignSummary.address,
            milestoneId: 1,
          }),
          error: rejection,
        }),
      ),
    )
  })

  test('hides object and release for a canceled campaign in a challenge window', () => {
    scene(
      { update, view },
      given(testData.canceledModel),
      expect(text('Canceled')).toExist(),
      expect(role('button', { name: 'Object' })).not.toExist(),
      expect(role('button', { name: 'Release' })).not.toExist(),
    )
  })

  test('withdraws available creator credit', () => {
    scene(
      { update, view },
      given(withdrawModel),
      expect(role('button', { name: 'Withdraw creator credit' })).toExist(),
      click(role('button', { name: 'Withdraw creator credit' })),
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

  test('finalizes a funding outcome after the chain deadline', () => {
    scene(
      { update, view },
      given(finalizeModel),
      expect(role('button', { name: 'Finalize outcome' })).toExist(),
      click(role('button', { name: 'Finalize outcome' })),
      Command.resolve(
        SubmitTransaction,
        Message.FailedSubmitTransaction({
          intent: TransactionIntent.Finalize({
            campaign: testData.campaignSummary.address,
          }),
          error: rejection,
        }),
      ),
    )
  })

  test('disables writes on the wrong network', () => {
    scene(
      { update, view },
      given(
        modifyFields(testData.fundingModel, {
          wallet: () =>
            WalletState.WrongNetwork({
              account: testData.donorSnapshot.account,
              chainId: 1,
              expectedChainId: testData.config.chainId,
            }),
        }),
      ),
      expect(text('Wrong network 1')).toExist(),
      expect(role('button', { name: 'Contribute' })).toBeDisabled(),
    )
  })

  test('renders confirmed, reverted, and wallet-rejected feedback', () => {
    scene(
      { update, view },
      given(
        modifyFields(testData.pendingModel, {
          transaction: () =>
            TransactionState.Confirmed({
              intent: testData.pendingIntent,
              hash: testData.transactionHash,
              blockNumber: 42n,
            }),
        }),
      ),
      expect(text('Confirmed')).toExist(),
    )
    scene(
      { update, view },
      given(
        modifyFields(testData.pendingModel, {
          transaction: () =>
            TransactionState.Reverted({
              intent: testData.pendingIntent,
              hash: testData.transactionHash,
              blockNumber: 43n,
            }),
        }),
      ),
      expect(text('Reverted')).toExist(),
    )
    scene(
      { update, view },
      given(
        modifyFields(testData.pendingModel, {
          transaction: () =>
            TransactionState.WalletRejected({
              intent: testData.pendingIntent,
              error: rejection,
            }),
        }),
      ),
      expect(text('Wallet rejected')).toExist(),
    )
  })

  test('renders empty and error ledger states', () => {
    scene(
      { update, view },
      given(
        modifyFields(testData.connectedModel, {
          campaigns: () => CampaignListState.Ready({ campaigns: [] }),
        }),
      ),
      expect(text('The ledger is empty.')).toExist(),
    )

    scene(
      { update, view },
      given(
        modifyFields(testData.initialModel, {
          campaigns: () =>
            CampaignListState.Failed({
              error: {
                operation: 'list campaigns',
                code: 'RPC_UNAVAILABLE',
                message: 'The campaign RPC is unavailable.',
                retryable: true,
              },
            }),
        }),
      ),
      expect(text('The campaign RPC is unavailable.')).toExist(),
      expect(role('button', { name: 'Retry campaign read' })).toExist(),
    )
  })

  test('renders a selected-campaign read failure with a way back', () => {
    scene(
      { update, view },
      given(
        modifyFields(testData.connectedModel, {
          maybeSelectedAddress: () =>
            Option.some(testData.campaignSummary.address),
          campaignDetail: () =>
            CampaignDetailState.Failed({
              error: {
                operation: 'read campaign detail',
                code: 'INVALID_RESPONSE',
                message: 'The campaign detail could not be verified.',
                retryable: false,
              },
            }),
        }),
      ),
      expect(text('The campaign detail could not be verified.')).toExist(),
      expect(role('button', { name: 'Back to ledger' })).toExist(),
    )
  })

  test('keeps the contribution form addressable by a stable selector', () => {
    scene(
      { update, view },
      given(testData.fundingModel),
      expect(selector('.contribution-form')).toExist(),
    )
  })
})
