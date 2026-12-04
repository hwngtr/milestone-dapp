import { Option } from 'effect'
import {
  Command,
  Mount,
  Subscription,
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
  CopyText,
  HashEvidenceNote,
  LoadCampaignDetail,
  LoadCampaigns,
  LoadFactoryInfo,
  PersistTheme,
  ReadWallet,
  SubmitTransaction,
  SwitchNetwork,
  WaitForReceipt,
} from './commands'
import { MountEscrowStage } from './craft/escrow-stage'
import {
  MountDotGrid,
  MountHoldConfirm,
  MountShellEffects,
} from './craft/tactile'
import { formatDeadlineInput } from './domain'
import { update, view } from './main'
import { Message } from './message'
import {
  type ActionError,
  CampaignDetailState,
  CampaignListState,
  CampaignStatus,
  FactoryInfoState,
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

const receiptFailure: ActionError = {
  operation: 'wait for transaction receipt',
  code: 'RECEIPT_PENDING',
  message: 'The receipt is not available yet.',
  retryable: true,
}

const accountChanged: ActionError = {
  operation: 'submit transaction',
  code: 'WALLET_ACCOUNT_CHANGED',
  message:
    'Submit transaction stopped because the wallet account changed. Select the account shown in the app, then retry.',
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
        storedStatus: () => CampaignStatus.Completed(),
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

const resolveShellMounts = () =>
  Mount.resolveAll([MountShellEffects, Message.CompletedMountShellEffects()])

const resolveDetailMounts = () =>
  Mount.resolveAll(
    [MountShellEffects, Message.CompletedMountShellEffects()],
    [MountDotGrid, Message.CompletedMountDotGrid()],
    [MountEscrowStage, Message.CompletedMountEscrowStage()],
  )

const resolveHoldDetailMounts = () =>
  Mount.resolveAll(
    [MountShellEffects, Message.CompletedMountShellEffects()],
    [MountDotGrid, Message.CompletedMountDotGrid()],
    [MountEscrowStage, Message.CompletedMountEscrowStage()],
    [MountHoldConfirm, Message.CompletedMountHoldConfirm()],
  )

describe('application view', () => {
  test('renders the ledger shell, wallet action, and creation form', () => {
    scene(
      { update, view },
      given(testData.initialModel),
      resolveShellMounts(),
      expect(text('Milestone')).toExist(),
      expect(role('button', { name: 'Connect wallet' })).toExist(),
      expect(role('button', { name: '+7d' })).not.toExist(),
      expect(label('Title')).toExist(),
      expect(label('Goal in ETH')).toExist(),
      expect(text('Campaign ledger')).toExist(),
    )
  })

  test('shows factory read failure and retries through ledger refresh', () => {
    const factoryReadFailure: ActionError = {
      operation: 'read factory info',
      code: 'RPC_UNAVAILABLE',
      message: 'Factory data could not be read.',
      retryable: true,
    }

    scene(
      { update, view },
      given(
        modifyFields(testData.initialModel, {
          campaigns: () => CampaignListState.Ready({ campaigns: [] }),
          factoryInfo: () =>
            FactoryInfoState.Failed({ error: factoryReadFailure }),
        }),
      ),
      resolveShellMounts(),
      expect(text(factoryReadFailure.message)).toExist(),
      expect(role('button', { name: 'Retry factory read' })).toBeEnabled(),
      expect(role('button', { name: '+7d' })).not.toExist(),
      expect(role('button', { name: 'Refresh' })).toBeEnabled(),
      click(role('button', { name: 'Refresh' })),
      Command.expectExact(
        LoadCampaigns({ requestId: 2 }),
        LoadFactoryInfo({ requestId: 2 }),
      ),
      Command.resolveAllExact(
        [
          LoadCampaigns({ requestId: 2 }),
          Message.CompletedLoadCampaigns({ requestId: 2, campaigns: [] }),
        ],
        [
          LoadFactoryInfo({ requestId: 2 }),
          Message.CompletedLoadFactoryInfo({
            requestId: 2,
            info: testData.factoryInfo,
          }),
        ],
      ),
      expect(text(factoryReadFailure.message)).not.toExist(),
      expect(role('button', { name: '+7d' })).toExist(),
    )
  })

  test('connects a wallet through the rendered control', () => {
    scene(
      { update, view },
      given(testData.initialModel),
      resolveShellMounts(),
      click(role('button', { name: 'Connect wallet' })),
      expect(text('Connecting wallet…')).toExist(),
      Command.resolve(
        ConnectWallet,
        Message.CompletedConnectWallet({
          requestId: 2,
          snapshot: testData.donorSnapshot,
        }),
      ),
      expect(text('Connected')).toExist(),
    )
  })

  test('disables writes while a wallet change refreshes the account', () => {
    scene(
      { update, view },
      given(testData.fundingModel),
      resolveDetailMounts(),
      Subscription.emit(Message.WalletChanged()),
      Command.expectExact(ReadWallet({ requestId: 2 })),
      expect(role('button', { name: 'Contribute' })).toBeDisabled(),
      expect(label('Contribution in ETH')).toBeDisabled(),
      expect(text('Connecting wallet…')).toExist(),
      Command.resolve(
        ReadWallet({ requestId: 2 }),
        Message.CompletedReadWallet({
          requestId: 1,
          maybeSnapshot: Option.some(testData.donorSnapshot),
        }),
      ),
      expect(role('button', { name: 'Contribute' })).toBeDisabled(),
      expect(label('Contribution in ETH')).toBeDisabled(),
    )
  })

  test('clears stale wallet authorization when the account changes during signing', () => {
    const refundIntent = TransactionIntent.ClaimRefund({
      campaign: testData.campaignSummary.address,
    })
    scene(
      { update, view },
      given(testData.failedModel),
      resolveHoldDetailMounts(),
      click(role('button', { name: 'Claim refund' })),
      Command.expectExact(
        SubmitTransaction({
          requestId: 1,
          intent: refundIntent,
          expectedAccount: testData.donorSnapshot.account,
        }),
      ),
      expect(text('Signing')).toExist(),
      Command.resolve(
        SubmitTransaction,
        Message.FailedSubmitTransaction({
          requestId: 1,
          intent: refundIntent,
          error: accountChanged,
        }),
      ),
      Command.expectExact(ReadWallet({ requestId: 2 })),
      expect(text('Connecting wallet…')).toExist(),
      expect(text('Signing')).not.toExist(),
      expect(role('button', { name: 'Claim refund' })).toBeDisabled(),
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
      Mount.expectEnded(MountEscrowStage, MountDotGrid, MountHoldConfirm),
      Command.resolve(
        LoadCampaignDetail,
        Message.CompletedLoadCampaignDetail({
          address: testData.campaignSummary.address,
          requestId: 1,
          detail: testData.failedDetail,
        }),
      ),
      Mount.resolveAll(
        [MountEscrowStage, Message.CompletedMountEscrowStage()],
        [MountDotGrid, Message.CompletedMountDotGrid()],
        [MountHoldConfirm, Message.CompletedMountHoldConfirm()],
      ),
      expect(text('Connected')).toExist(),
      expect(role('button', { name: 'Claim refund' })).toBeEnabled(),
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
      resolveShellMounts(),
      expect(text('Wrong network 1')).toExist(),
      expect(role('button', { name: 'Switch network' })).toExist(),
      click(role('button', { name: 'Switch network' })),
      Command.resolve(
        SwitchNetwork,
        Message.CompletedSwitchNetwork({
          requestId: 2,
          snapshot: testData.donorSnapshot,
        }),
      ),
      expect(text('Connected')).toExist(),
    )
  })

  test('opens a campaign and loads its detail', () => {
    scene(
      { update, view },
      given(testData.connectedModel),
      resolveShellMounts(),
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
      Mount.resolveAll(
        [MountEscrowStage, Message.CompletedMountEscrowStage()],
        [MountDotGrid, Message.CompletedMountDotGrid()],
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
      resolveDetailMounts(),
      type(label('Contribution in ETH'), '1'),
      click(role('button', { name: 'Contribute' })),
      expect(text('Signing')).toExist(),
      Command.resolve(
        SubmitTransaction,
        Message.CompletedSubmitTransaction({
          requestId: 1,
          intent: testData.pendingIntent,
          hash: testData.transactionHash,
        }),
      ),
      expect(text('Pending')).toExist(),
      Command.resolve(
        WaitForReceipt,
        Message.FailedWaitForReceipt({
          requestId: 1,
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
          requestId: 1,
          intent: testData.pendingIntent,
          hash: testData.transactionHash,
        }),
      ),
      expect(text('Pending')).toExist(),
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
      resolveDetailMounts(),
      expect(role('button', { name: 'Contribute' })).toBeDisabled(),
      expect(text('Pending')).toExist(),
    )
  })

  test('keeps creation submit locked during another transaction', () => {
    scene(
      { update, view },
      given(
        modifyFields(testData.pendingModel, {
          maybeSelectedAddress: () => Option.none(),
        }),
      ),
      resolveShellMounts(),
      expect(label('Title')).toBeEnabled(),
      expect(
        role('button', { name: 'Transaction in progress' }),
      ).toBeDisabled(),
    )
  })

  test('delivers a milestone with an evidence hash', () => {
    scene(
      { update, view },
      given(testData.creatorModel),
      resolveDetailMounts(),
      type(label('Evidence hash for milestone 1'), testData.evidenceHash),
      click(first(all.role('button', { name: 'Deliver with evidence hash' }))),
      expect(text('Signing')).toExist(),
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
      expect(text('Wallet rejected')).toExist(),
    )
  })

  test('keeps evidence values and errors scoped to each milestone', () => {
    scene(
      { update, view },
      given(testData.creatorModel),
      resolveDetailMounts(),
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
          requestId: 1,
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
      resolveDetailMounts(),
      expect(role('button', { name: 'Release' })).toExist(),
      click(role('button', { name: 'Release' })),
      Command.resolve(
        SubmitTransaction,
        Message.FailedSubmitTransaction({
          requestId: 1,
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
      resolveHoldDetailMounts(),
      expect(role('button', { name: 'Claim refund' })).toExist(),
      click(role('button', { name: 'Claim refund' })),
      Command.resolve(
        SubmitTransaction,
        Message.FailedSubmitTransaction({
          requestId: 1,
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
      resolveShellMounts(),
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
      expect(text('Wallet rejected')).toExist(),
    )
  })

  test('objects to a milestone while its challenge window is open', () => {
    scene(
      { update, view },
      given(objectModel),
      resolveHoldDetailMounts(),
      expect(role('button', { name: 'Object' })).toExist(),
      click(role('button', { name: 'Object' })),
      Command.resolve(
        SubmitTransaction,
        Message.FailedSubmitTransaction({
          requestId: 1,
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
      resolveHoldDetailMounts(),
      expect(text('Canceled')).toExist(),
      expect(role('button', { name: 'Object' })).not.toExist(),
      expect(role('button', { name: 'Release' })).not.toExist(),
    )
  })

  test('withdraws available creator credit', () => {
    scene(
      { update, view },
      given(withdrawModel),
      resolveDetailMounts(),
      expect(role('button', { name: 'Withdraw creator credit' })).toExist(),
      click(role('button', { name: 'Withdraw creator credit' })),
      Command.resolve(
        SubmitTransaction,
        Message.FailedSubmitTransaction({
          requestId: 1,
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
      resolveHoldDetailMounts(),
      expect(role('button', { name: 'Finalize outcome' })).toExist(),
      click(role('button', { name: 'Finalize outcome' })),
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
      resolveDetailMounts(),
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
      resolveDetailMounts(),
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
      resolveDetailMounts(),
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
      resolveDetailMounts(),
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
      resolveShellMounts(),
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
      resolveShellMounts(),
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
      resolveShellMounts(),
      expect(text('The campaign detail could not be verified.')).toExist(),
      expect(role('button', { name: 'Back to ledger' })).toExist(),
    )
  })

  test('keeps the contribution form addressable by a stable selector', () => {
    scene(
      { update, view },
      given(testData.fundingModel),
      resolveDetailMounts(),
      expect(selector('.contribution-form')).toExist(),
    )
  })

  test('shows a live milestone tally while typing in the creation form', () => {
    scene(
      { update, view },
      given(testData.connectedModel),
      resolveShellMounts(),
      type(label('Goal in ETH'), '10'),
      type(label('Milestone amounts in ETH'), '4, 3'),
      expect(text('2 milestones · 7 of 10 ETH · 3 ETH unassigned')).toExist(),
      type(label('Milestone amounts in ETH'), '4, 3, 3'),
      expect(text('3 milestones · 10 of 10 ETH ✓')).toExist(),
    )
  })

  test('explains why no action is available in campaign controls', () => {
    scene(
      { update, view },
      given(
        modifyFields(testData.fundingModel, {
          wallet: () => WalletState.Disconnected(),
        }),
      ),
      resolveDetailMounts(),
      expect(
        text('Connect a wallet to contribute. Reading works without one.'),
      ).toExist(),
    )
  })

  test('toggles surface theme, audio mute, and shortcuts dialog from the masthead', () => {
    scene(
      { update, view },
      given(testData.initialModel),
      resolveShellMounts(),
      click(role('button', { name: 'Switch to warm paper theme' })),
      Command.resolve(
        PersistTheme({ theme: 'paper' }),
        Message.CompletedPersistTheme(),
      ),
      expect(role('button', { name: 'Switch to Effect dark theme' })).toExist(),
      click(role('button', { name: 'Mute audio cues' })),
      expect(role('button', { name: 'Unmute audio cues' })).toExist(),
      click(role('button', { name: 'Keyboard shortcuts' })),
      expect(role('dialog')).toExist(),
      expect(text('Shortcuts')).toExist(),
    )
  })

  test('shows live quorum progress and steps through the Campaign.sol proof drawer', () => {
    scene(
      { update, view },
      given(objectModel),
      resolveHoldDetailMounts(),
      expect(text('19% veto quorum · 1 / 5 ETH')).toExist(),
      click(role('button', { name: 'Contract proof' })),
      expect(text('Step 1/6')).toExist(),
      expect(text('contribute() external payable')).toExist(),
      click(role('button', { name: 'Next proof step' })),
      expect(text('Step 2/6')).toExist(),
      click(role('button', { name: 'Close contract proof drawer' })),
      expect(
        role('region', { name: 'Campaign.sol source snippet' }),
      ).not.toExist(),
    )
  })

  test('applies chain-time deadline presets in the creation form', () => {
    scene(
      { update, view },
      given(testData.connectedModel),
      resolveShellMounts(),
      click(role('button', { name: '+7d' })),
      expect(label('Deadline')).toHaveValue(
        formatDeadlineInput(testData.factoryInfo.chainTimestamp, 7),
      ),
    )
  })

  test('hashes a plaintext evidence note into a 0x evidence hash', () => {
    scene(
      { update, view },
      given(testData.creatorModel),
      resolveDetailMounts(),
      type(
        label('Evidence note or CID for milestone 1'),
        'ipfs://bafy-milestone-1-report',
      ),
      click(first(all.role('button', { name: 'Hash to 0x' }))),
      Command.resolve(
        HashEvidenceNote({
          milestoneId: 0,
          note: 'ipfs://bafy-milestone-1-report',
        }),
        Message.CompletedHashEvidenceNote({
          milestoneId: 0,
          hash: testData.evidenceHash,
        }),
      ),
      expect(label('Evidence hash for milestone 1')).toHaveValue(
        testData.evidenceHash,
      ),
    )
  })

  test('shows corrective feedback instead of Copied when the clipboard fails', () => {
    scene(
      { update, view },
      given(testData.initialModel),
      resolveShellMounts(),
      click(selector('.site-footer .copy-pill')),
      Command.resolve(
        CopyText,
        Message.FailedCopyValue({
          targetId: 'footer-factory',
          label: 'factory address',
          error: {
            operation: 'copy value to clipboard',
            code: 'CLIPBOARD_WRITE_FAILED',
            message:
              'The browser did not copy the value. Select the value and copy it manually.',
            retryable: true,
          },
        }),
      ),
      expect(text('Copy failed. Select and copy manually.')).toExist(),
      expect(text('Copied ✓')).not.toExist(),
    )
  })

  test('wipes the create campaign form after transaction confirmation', () => {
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

    scene(
      { update, view },
      given(testData.connectedModel),
      resolveShellMounts(),
      type(label('Title'), 'Tool library'),
      type(label('Goal in ETH'), '10'),
      type(label('Deadline'), futureDeadline),
      type(label('Challenge window in days'), '7'),
      type(label('Milestone amounts in ETH'), '4, 3, 3'),
      click(role('button', { name: 'Create campaign' })),
      expect(label('Title')).toBeDisabled(),
      expect(label('Goal in ETH')).toBeDisabled(),
      expect(label('Deadline')).toBeDisabled(),
      expect(label('Challenge window in days')).toBeDisabled(),
      expect(label('Milestone amounts in ETH')).toBeDisabled(),
      Command.resolve(
        SubmitTransaction,
        Message.CompletedSubmitTransaction({
          requestId: 1,
          intent: createIntent,
          hash: testData.transactionHash,
        }),
      ),
      Command.resolve(
        WaitForReceipt({
          requestId: 1,
          intent: createIntent,
          hash: testData.transactionHash,
        }),
        Message.CompletedWaitForReceipt({
          requestId: 1,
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
      expect(text('Confirmed')).toExist(),
      expect(label('Title')).toHaveValue(''),
      expect(label('Goal in ETH')).toHaveValue(''),
      expect(label('Deadline')).toHaveValue(''),
      expect(label('Challenge window in days')).toHaveValue('5'),
      expect(label('Milestone amounts in ETH')).toHaveValue(''),
    )
  })

  test('renders vault split bar, dual rail, veto preview, and on-chain activity log', () => {
    const detailWithActivity = {
      ...testData.activeDetail,
      milestones: testData.activeDetail.milestones.map(milestone =>
        milestone.id === 1
          ? modifyFields(milestone, {
              windowEndsAt: () =>
                testData.activeDetail.chainTimestamp + 100_000n,
            })
          : milestone,
      ),
      activity: [
        {
          id: `${testData.transactionHash}:0`,
          kind: 'Delivered' as const,
          blockNumber: 42n,
          txHash: testData.transactionHash,
          summary: 'Milestone #2 delivered',
        },
      ],
    }
    const activeWithActivityModel = modifyFields(testData.fundingModel, {
      campaignDetail: () =>
        CampaignDetailState.Ready({ detail: detailWithActivity }),
    })

    scene(
      { update, view },
      given(activeWithActivityModel),
      resolveHoldDetailMounts(),
      expect(text('Vault split')).toExist(),
      expect(text(/Window elapsed/)).toExist(),
      expect(text(/moves objection weight/)).toExist(),
      expect(text('On-chain activity')).toExist(),
      expect(text('Milestone #2 delivered')).toExist(),
      expect(text('#42')).toExist(),
    )
  })

  test('canceling a stuck signing transaction unlocks the create campaign form', () => {
    const createIntent = TransactionIntent.CreateCampaign({
      title: 'Tool library',
      goal: 10_000_000_000_000_000_000n,
      deadline: BigInt(Math.floor(new Date(futureDeadline).getTime() / 1_000)),
      challengeWindow: 604_800n,
      milestoneAmounts: [
        4_000_000_000_000_000_000n,
        3_000_000_000_000_000_000n,
        3_000_000_000_000_000_000n,
      ],
    })
    const signingModel = modifyFields(testData.connectedModel, {
      transactionRequestId: () => 1,
      transaction: () =>
        TransactionState.Signing({
          intent: createIntent,
          expectedAccount: testData.donorSnapshot.account,
        }),
    })
    scene(
      { update, view },
      given(signingModel),
      resolveShellMounts(),
      expect(label('Title')).toBeDisabled(),
      expect(role('button', { name: 'Cancel wait' })).toExist(),
      click(role('button', { name: 'Cancel wait' })),
      expect(label('Title')).not.toBeDisabled(),
      expect(role('button', { name: 'Create campaign' })).not.toBeDisabled(),
    )
  })
})
