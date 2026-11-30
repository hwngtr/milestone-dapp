import { Deferred, Effect, Option, Stream } from 'effect'
import { Mount } from 'foldkit'
import {
  Mount as SceneMount,
  given,
  scene,
  expect as sceneExpect,
  selector,
  text,
} from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { Application, RendererType } from 'pixi.js'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { update } from '../main'
import { Message } from '../message'
import {
  type ActionError,
  CampaignStatus,
  MilestoneStatus,
  TransactionIntent,
  TransactionState,
} from '../model'
import { testData } from '../test-fixtures'
import {
  type EscrowStageSnapshot,
  MountEscrowStage,
  type StageVisualState,
  ambientEndpointFade,
  ambientHeartbeatAlpha,
  buildEscrowStageSnapshot,
  detectCompletionTransitions,
  escrowStageView,
  estimateTextWidth,
  resolveAmbientFocusKey,
  rollupStageState,
} from './escrow-stage'
import { MountDotGrid } from './tactile'

const rpcFailure: ActionError = {
  operation: 'wait for transaction receipt',
  code: 'RPC_UNAVAILABLE',
  message: 'The RPC did not answer.',
  retryable: true,
}

const walletRejection: ActionError = {
  operation: 'submit transaction',
  code: 'USER_REJECTED',
  message: 'The wallet rejected the request.',
  retryable: true,
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('estimateTextWidth', () => {
  test('returns 0 for empty text and scales deterministically by 0.56 * fontSize', () => {
    expect(estimateTextWidth('', 12)).toBe(0)
    expect(estimateTextWidth('Escrow', 10)).toBeCloseTo(33.6, 5)
    expect(estimateTextWidth('M01 · 4 ETH', 12)).toBeCloseTo(11 * 12 * 0.56, 5)
  })
})

describe('rollupStageState', () => {
  test('follows failed > interrupted > running > completed > idle priority', () => {
    expect(rollupStageState([])).toBe('idle')
    expect(rollupStageState(['idle', 'idle'])).toBe('idle')
    expect(rollupStageState(['idle', 'completed'])).toBe('completed')
    expect(rollupStageState(['idle', 'completed', 'running'])).toBe('running')
    expect(
      rollupStageState(['idle', 'completed', 'running', 'interrupted']),
    ).toBe('interrupted')
    expect(
      rollupStageState([
        'idle',
        'completed',
        'running',
        'interrupted',
        'failed',
      ]),
    ).toBe('failed')

    const allStates: ReadonlyArray<StageVisualState> = [
      'completed',
      'interrupted',
      'failed',
    ]
    expect(rollupStageState(allStates)).toBe('failed')
  })
})

describe('buildEscrowStageSnapshot', () => {
  test('serializes Funding detail cleanly to JSON with idle state and pool metrics', () => {
    const snapshot = buildEscrowStageSnapshot(
      testData.fundingDetail,
      TransactionState.Idle(),
      'dark',
    )

    expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot)
    expect(snapshot.campaignStatus).toBe('Funding')
    expect(snapshot.poolAmountEth).toBe('4')
    expect(snapshot.goalAmountEth).toBe('10')
    expect(snapshot.fundingPercent).toBe(40)
    expect(snapshot.lockedDepositEth).toBe('0.1')
    expect(snapshot.creatorCreditEth).toBe('0')
    expect(snapshot.theme).toBe('dark')
    expect(snapshot.visualState).toBe('idle')
    expect(snapshot.hasActiveMotion).toBe(false)
    expect(snapshot.transaction).toEqual({
      tag: 'Idle',
      label: 'Idle',
      intentTag: null,
      targetMilestoneId: null,
      visualState: 'idle',
    })
    expect(snapshot.milestones).toHaveLength(3)
    expect(snapshot.milestones.every(m => m.visualState === 'idle')).toBe(true)
    expect(snapshot.milestones.every(m => m.quorumPercent === 0)).toBe(true)
  })

  test('reflects lazy deadline transition to Failed when funding deadline passes unmet', () => {
    const expiredDetail = modifyFields(testData.fundingDetail, {
      chainTimestamp: () => testData.campaignSummary.deadline,
    })
    const snapshot = buildEscrowStageSnapshot(
      expiredDetail,
      TransactionState.Idle(),
      'paper',
    )

    expect(snapshot.campaignStatus).toBe('Failed')
    expect(snapshot.theme).toBe('paper')
    expect(snapshot.visualState).toBe('failed')
  })

  test('models Active campaign with ChallengeWindow and Released milestones and quorumPercent', () => {
    const activeWindowAndReleased = modifyFields(testData.activeDetail, {
      creatorWithdrawableAmount: () => 4_000_000_000_000_000_000n,
      milestones: milestones =>
        milestones.map(milestone => {
          if (milestone.id === 0) {
            return modifyFields(milestone, {
              status: () => MilestoneStatus.Released(),
            })
          }
          if (milestone.id === 1) {
            return modifyFields(milestone, {
              objectionWeight: () => 2_500_000_000_000_000_001n,
              quorum: () => 5_000_000_000_000_000_001n,
            })
          }
          return milestone
        }),
    })

    const snapshot = buildEscrowStageSnapshot(
      activeWindowAndReleased,
      TransactionState.Idle(),
      'dark',
    )

    expect(snapshot.campaignStatus).toBe('Active')
    expect(snapshot.creatorCreditEth).toBe('4')
    expect(snapshot.visualState).toBe('running')
    expect(snapshot.hasActiveMotion).toBe(true)
    expect(snapshot.milestones[0]?.statusTag).toBe('Released')
    expect(snapshot.milestones[0]?.visualState).toBe('completed')
    expect(snapshot.milestones[1]?.statusTag).toBe('ChallengeWindow')
    expect(snapshot.milestones[1]?.visualState).toBe('running')
    expect(snapshot.milestones[1]?.quorumPercent).toBe(50)
    expect(snapshot.milestones[2]?.statusTag).toBe('Pending')
    expect(snapshot.milestones[2]?.visualState).toBe('idle')
  })

  test('keeps Active campaign idle rather than completed when only some milestones are Released', () => {
    const partialReleased = modifyFields(testData.activeDetail, {
      milestones: milestones =>
        milestones.map(milestone => {
          if (milestone.id === 0) {
            return modifyFields(milestone, {
              status: () => MilestoneStatus.Released(),
            })
          }
          if (milestone.id === 1) {
            return modifyFields(milestone, {
              status: () => MilestoneStatus.Pending(),
            })
          }
          return milestone
        }),
    })

    const snapshot = buildEscrowStageSnapshot(
      partialReleased,
      TransactionState.Idle(),
      'dark',
    )

    expect(snapshot.milestones[0]?.visualState).toBe('completed')
    expect(snapshot.milestones[1]?.visualState).toBe('idle')
    expect(snapshot.visualState).toBe('idle')
  })

  test('marks Completed campaign as completed', () => {
    const completedDetail = modifyFields(testData.activeDetail, {
      storedStatus: () => CampaignStatus.Completed(),
      lockedDeposit: () => 0n,
      creatorWithdrawableAmount: () => 10_100_000_000_000_000_000n,
      milestones: milestones =>
        milestones.map(milestone =>
          modifyFields(milestone, {
            status: () => MilestoneStatus.Released(),
          }),
        ),
    })

    const snapshot = buildEscrowStageSnapshot(
      completedDetail,
      TransactionState.Idle(),
      'dark',
    )

    expect(snapshot.campaignStatus).toBe('Completed')
    expect(snapshot.visualState).toBe('completed')
    expect(snapshot.hasActiveMotion).toBe(false)
    expect(snapshot.milestones.every(m => m.visualState === 'completed')).toBe(
      true,
    )
  })

  test('models Canceled campaigns and Vetoed milestones with interrupted and failed priority', () => {
    const canceledSnapshot = buildEscrowStageSnapshot(
      testData.canceledDetail,
      TransactionState.Idle(),
      'paper',
    )
    expect(canceledSnapshot.campaignStatus).toBe('Canceled')
    expect(canceledSnapshot.visualState).toBe('interrupted')
    expect(canceledSnapshot.milestones[1]?.visualState).toBe('interrupted')

    const vetoedDetail = modifyFields(testData.canceledDetail, {
      milestones: milestones =>
        milestones.map(milestone =>
          milestone.id === 1
            ? modifyFields(milestone, {
                status: () => MilestoneStatus.Vetoed(),
                objectionWeight: () => 6_000_000_000_000_000_000n,
                quorum: () => 5_000_000_000_000_000_001n,
              })
            : milestone,
        ),
    })

    const vetoedSnapshot = buildEscrowStageSnapshot(
      vetoedDetail,
      TransactionState.Idle(),
      'dark',
    )
    expect(vetoedSnapshot.milestones[1]?.statusTag).toBe('Vetoed')
    expect(vetoedSnapshot.milestones[1]?.quorumPercent).toBe(100)
    expect(vetoedSnapshot.milestones[1]?.visualState).toBe('failed')
    expect(vetoedSnapshot.visualState).toBe('failed')
  })

  test('propagates Pending, Reverted, WalletRejected, and Confirmed transaction states', () => {
    const pendingSnapshot = buildEscrowStageSnapshot(
      testData.fundingDetail,
      TransactionState.Pending({
        intent: testData.pendingIntent,
        hash: testData.transactionHash,
      }),
      'dark',
    )
    expect(pendingSnapshot.transaction.tag).toBe('Pending')
    expect(pendingSnapshot.transaction.visualState).toBe('running')
    expect(pendingSnapshot.visualState).toBe('running')
    expect(pendingSnapshot.hasActiveMotion).toBe(true)

    const deliverPending = buildEscrowStageSnapshot(
      testData.activeDetail,
      TransactionState.Pending({
        intent: TransactionIntent.Deliver({
          campaign: testData.campaignSummary.address,
          milestoneId: 0,
          evidenceHash: testData.evidenceHash,
        }),
        hash: testData.transactionHash,
      }),
      'dark',
    )
    expect(deliverPending.transaction.targetMilestoneId).toBe(0)
    expect(deliverPending.milestones[0]?.visualState).toBe('running')

    const revertedSnapshot = buildEscrowStageSnapshot(
      testData.fundingDetail,
      TransactionState.Reverted({
        intent: testData.pendingIntent,
        hash: testData.transactionHash,
        blockNumber: 12n,
      }),
      'dark',
    )
    expect(revertedSnapshot.transaction.tag).toBe('Reverted')
    expect(revertedSnapshot.transaction.visualState).toBe('failed')
    expect(revertedSnapshot.visualState).toBe('failed')
    expect(revertedSnapshot.hasActiveMotion).toBe(false)

    const rejectedSnapshot = buildEscrowStageSnapshot(
      testData.fundingDetail,
      TransactionState.WalletRejected({
        intent: testData.pendingIntent,
        error: walletRejection,
      }),
      'dark',
    )
    expect(rejectedSnapshot.transaction.visualState).toBe('interrupted')
    expect(rejectedSnapshot.visualState).toBe('interrupted')

    const receiptUnknownSnapshot = buildEscrowStageSnapshot(
      testData.fundingDetail,
      TransactionState.ReceiptUnknown({
        intent: testData.pendingIntent,
        hash: testData.transactionHash,
        error: rpcFailure,
      }),
      'dark',
    )
    expect(receiptUnknownSnapshot.transaction.visualState).toBe('interrupted')
    expect(receiptUnknownSnapshot.visualState).toBe('interrupted')

    const confirmedSnapshot = buildEscrowStageSnapshot(
      testData.fundingDetail,
      TransactionState.Confirmed({
        intent: testData.pendingIntent,
        hash: testData.transactionHash,
        blockNumber: 42n,
      }),
      'dark',
    )
    expect(confirmedSnapshot.transaction.visualState).toBe('completed')
    expect(confirmedSnapshot.visualState).toBe('completed')
  })
})

describe('detectCompletionTransitions', () => {
  test('does not fire on initial snapshot and fires once per newly Released milestone or Confirmed tx', () => {
    const releaseIntent = TransactionIntent.Release({
      campaign: testData.campaignSummary.address,
      milestoneId: 1,
    })
    const beforeSnapshot = buildEscrowStageSnapshot(
      testData.activeDetail,
      TransactionState.Pending({
        intent: releaseIntent,
        hash: testData.transactionHash,
      }),
      'dark',
    )

    expect(detectCompletionTransitions(Option.none(), beforeSnapshot)).toEqual(
      [],
    )

    const releasedDetail = modifyFields(testData.activeDetail, {
      milestones: milestones =>
        milestones.map(milestone =>
          milestone.id === 1
            ? modifyFields(milestone, {
                status: () => MilestoneStatus.Released(),
              })
            : milestone,
        ),
    })

    const afterSnapshot = buildEscrowStageSnapshot(
      releasedDetail,
      TransactionState.Confirmed({
        intent: releaseIntent,
        hash: testData.transactionHash,
        blockNumber: 99n,
      }),
      'dark',
    )

    expect(
      detectCompletionTransitions(Option.some(beforeSnapshot), afterSnapshot),
    ).toEqual([{ key: 'milestone-1', milestoneId: 1 }])

    const contributeConfirmed = buildEscrowStageSnapshot(
      testData.fundingDetail,
      TransactionState.Confirmed({
        intent: testData.pendingIntent,
        hash: testData.transactionHash,
        blockNumber: 100n,
      }),
      'dark',
    )
    const contributeBefore = buildEscrowStageSnapshot(
      testData.fundingDetail,
      TransactionState.Idle(),
      'dark',
    )
    expect(
      detectCompletionTransitions(
        Option.some(contributeBefore),
        contributeConfirmed,
      ),
    ).toEqual([{ key: 'tx-Contribute', milestoneId: null }])
  })
})

describe('escrowStageView and MountEscrowStage', () => {
  test('renders .escrow-stage-wrap with snapshot attribute, OnMount, and fallback summary', () => {
    const expectedSnapshot = buildEscrowStageSnapshot(
      testData.fundingDetail,
      testData.fundingModel.transaction,
      testData.fundingModel.theme,
    )

    scene(
      {
        update,
        view: (model, h) => escrowStageView(model, testData.fundingDetail, h),
      },
      given(testData.fundingModel),
      SceneMount.expectExact(MountEscrowStage, MountDotGrid),
      SceneMount.resolve(MountEscrowStage, Message.CompletedMountEscrowStage()),
      SceneMount.resolve(MountDotGrid, Message.CompletedMountDotGrid()),
      sceneExpect(selector('.escrow-stage-wrap')).toExist(),
      sceneExpect(selector('.escrow-stage-dot-grid')).toExist(),
      sceneExpect(selector('.dot-grid-canvas')).toBeAbsent(),
      sceneExpect(selector('.escrow-stage-wrap')).toHaveAttr(
        'data-escrow-snapshot',
        JSON.stringify(expectedSnapshot),
      ),
      sceneExpect(selector('.escrow-stage-wrap')).toHaveAttr(
        'data-stage-state',
        'idle',
      ),
      sceneExpect(selector('.escrow-stage-fallback')).toExist(),
      sceneExpect(text('Raised 4 / 10 ETH · Deposit 0.1 ETH')).toExist(),
      sceneExpect(text('CREATOR CREDIT')).toExist(),
      sceneExpect(text('CREATOR PULL')).not.toExist(),
    )
  })

  test('labels Canceled settlement as creator credit and Completed settlement as creator pull', () => {
    scene(
      {
        update,
        view: (model, h) => escrowStageView(model, testData.canceledDetail, h),
      },
      given(testData.canceledModel),
      SceneMount.expectExact(MountEscrowStage, MountDotGrid),
      SceneMount.resolve(MountEscrowStage, Message.CompletedMountEscrowStage()),
      SceneMount.resolve(MountDotGrid, Message.CompletedMountDotGrid()),
      sceneExpect(text('CREATOR CREDIT')).toExist(),
      sceneExpect(text('DONOR REFUND')).not.toExist(),
    )

    const completedDetail = modifyFields(testData.activeDetail, {
      storedStatus: () => CampaignStatus.Completed(),
      lockedDeposit: () => 0n,
      creatorWithdrawableAmount: () => 10_100_000_000_000_000_000n,
      milestones: milestones =>
        milestones.map(milestone =>
          modifyFields(milestone, {
            status: () => MilestoneStatus.Released(),
          }),
        ),
    })

    scene(
      {
        update,
        view: (model, h) => escrowStageView(model, completedDetail, h),
      },
      given(testData.fundingModel),
      SceneMount.expectExact(MountEscrowStage, MountDotGrid),
      SceneMount.resolve(MountEscrowStage, Message.CompletedMountEscrowStage()),
      SceneMount.resolve(MountDotGrid, Message.CompletedMountDotGrid()),
      sceneExpect(text('CREATOR PULL')).toExist(),
      sceneExpect(text('CREATOR CREDIT')).not.toExist(),
    )
  })

  test('MountEscrowStage sets data-stage-fallback cleanly when WebGL is unavailable', async () => {
    const host = document.createElement('section')
    const snapshot = buildEscrowStageSnapshot(
      testData.fundingDetail,
      TransactionState.Idle(),
      'dark',
    )
    host.setAttribute('data-escrow-snapshot', JSON.stringify(snapshot))
    document.body.appendChild(host)

    const action = MountEscrowStage()
    const emissions = await Effect.runPromise(
      action
        .f(host, Mount.liveViewStateChanges)
        .pipe(Stream.take(1), Stream.runCollect),
    )

    expect(emissions).toEqual([Message.CompletedMountEscrowStage()])
    expect(host.getAttribute('data-stage-fallback')).toBe('true')
    host.remove()
  })

  test('destroys a successful Canvas renderer and uses the SVG fallback', async () => {
    const destroy = vi
      .spyOn(Application.prototype, 'destroy')
      .mockImplementation(() => {})
    vi.spyOn(Application.prototype, 'init').mockImplementation(
      async function (this: Application) {
        Object.defineProperty(this, 'renderer', {
          configurable: true,
          value: {
            type: RendererType.CANVAS,
            canvas: document.createElement('canvas'),
            renderPipes: {},
            destroyed: false,
          },
        })
      },
    )
    const host = document.createElement('section')
    host.setAttribute('data-stage-ready', 'true')
    host.setAttribute(
      'data-escrow-snapshot',
      JSON.stringify(
        buildEscrowStageSnapshot(
          testData.fundingDetail,
          TransactionState.Idle(),
          'dark',
        ),
      ),
    )
    document.body.appendChild(host)

    const emissions = await Effect.runPromise(
      MountEscrowStage()
        .f(host, Mount.liveViewStateChanges)
        .pipe(Stream.take(1), Stream.runCollect),
    )

    expect(emissions).toEqual([Message.CompletedMountEscrowStage()])
    expect(destroy).toHaveBeenCalledOnce()
    expect(host.getAttribute('data-stage-ready')).toBeNull()
    expect(host.getAttribute('data-stage-fallback')).toBe('true')
    expect(host.querySelector('canvas')).toBeNull()
    host.remove()
  })

  test('uses the SVG fallback before Pixi initialization when reduced motion is preferred', async () => {
    const init = vi.spyOn(Application.prototype, 'init')
    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    vi.spyOn(mediaQuery, 'matches', 'get').mockReturnValue(true)
    vi.spyOn(window, 'matchMedia').mockReturnValue(mediaQuery)
    const host = document.createElement('section')
    host.setAttribute('data-stage-ready', 'true')
    host.setAttribute(
      'data-escrow-snapshot',
      JSON.stringify(
        buildEscrowStageSnapshot(
          testData.fundingDetail,
          TransactionState.Idle(),
          'dark',
        ),
      ),
    )
    document.body.appendChild(host)

    const emissions = await Effect.runPromise(
      MountEscrowStage()
        .f(host, Mount.liveViewStateChanges)
        .pipe(Stream.take(1), Stream.runCollect),
    )

    expect(emissions).toEqual([Message.CompletedMountEscrowStage()])
    expect(init).not.toHaveBeenCalled()
    expect(host.getAttribute('data-stage-ready')).toBeNull()
    expect(host.getAttribute('data-stage-fallback')).toBe('true')
    expect(host.querySelector('canvas')).toBeNull()
    host.remove()
  })

  test('switches to the SVG fallback when a WebGL render fails', async () => {
    const render = vi.fn(() => {
      throw new Error('WebGL context lost')
    })
    vi.spyOn(Application.prototype, 'destroy').mockImplementation(() => {})
    vi.spyOn(Application.prototype, 'init').mockImplementation(
      async function (this: Application) {
        Object.defineProperty(this, 'renderer', {
          configurable: true,
          value: {
            type: RendererType.WEBGL,
            canvas: document.createElement('canvas'),
            renderPipes: {},
            destroyed: false,
            resize: vi.fn(),
            render,
          },
        })
        Object.defineProperty(this, 'ticker', {
          configurable: true,
          value: { stop: vi.fn() },
        })
      },
    )
    const frameCallbacks: Array<FrameRequestCallback> = []
    let nextFrameId = 0
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frameCallbacks.push(callback)
      nextFrameId += 1
      return nextFrameId
    })
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    const host = document.createElement('section')
    const snapshot: EscrowStageSnapshot = buildEscrowStageSnapshot(
      testData.activeDetail,
      TransactionState.Idle(),
      'dark',
    )
    host.setAttribute('data-escrow-snapshot', JSON.stringify(snapshot))
    document.body.appendChild(host)

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const mounted = yield* Deferred.make<void>()
          yield* Effect.forkScoped(
            Stream.runForEach(
              MountEscrowStage().f(host, Mount.liveViewStateChanges),
              () => Deferred.succeed(mounted, undefined),
            ),
          )
          yield* Deferred.await(mounted)

          expect(host.getAttribute('data-stage-ready')).toBe('true')
          expect(frameCallbacks.length).toBeGreaterThan(0)
          frameCallbacks
            .splice(0)
            .forEach(callback => callback(performance.now()))
          frameCallbacks
            .splice(0)
            .forEach(callback => callback(performance.now()))

          expect(render).toHaveBeenCalledOnce()
          frameCallbacks
            .splice(0)
            .forEach(callback => callback(performance.now()))
          expect(render).toHaveBeenCalledOnce()
          expect(host.getAttribute('data-stage-ready')).toBeNull()
          expect(host.getAttribute('data-stage-fallback')).toBe('true')
          expect(host.querySelector('canvas')).not.toBeNull()
        }),
      ),
    )
    host.remove()
  })
})

describe('ambient stage helpers', () => {
  test('ambientEndpointFade fades cleanly to 0 at endpoints and peaks at segment midpoints', () => {
    expect(ambientEndpointFade(0)).toBeCloseTo(0, 5)
    expect(ambientEndpointFade(0.25)).toBeCloseTo(1, 5)
    expect(ambientEndpointFade(0.5)).toBeCloseTo(0, 5)
    expect(ambientEndpointFade(0.75)).toBeCloseTo(1, 5)
  })

  test('ambientHeartbeatAlpha stays strictly inside 0.12..0.34 across the 4s sine cycle', () => {
    const samples = [0, 500, 1_000, 2_000, 3_000, 4_000].map(
      ambientHeartbeatAlpha,
    )
    for (const alpha of samples) {
      expect(alpha).toBeGreaterThanOrEqual(0.119)
      expect(alpha).toBeLessThanOrEqual(0.341)
    }
    expect(ambientHeartbeatAlpha(1_000)).toBeCloseTo(0.34, 4)
    expect(ambientHeartbeatAlpha(3_000)).toBeCloseTo(0.12, 4)
  })

  test('resolveAmbientFocusKey targets pool for Funding, next actionable milestone for Active, and settlement for Completed', () => {
    const makeLayout = (milestoneKeys: ReadonlyArray<string>) => ({
      milestones: milestoneKeys.map(key => ({ key })),
    })

    const fundingSnap = buildEscrowStageSnapshot(
      testData.fundingDetail,
      TransactionState.Idle(),
      'dark',
    )
    expect(
      resolveAmbientFocusKey(
        fundingSnap,
        makeLayout(['milestone-0', 'milestone-1', 'milestone-2']),
      ),
    ).toEqual(Option.some('pool'))

    const activeSnap = buildEscrowStageSnapshot(
      testData.activeDetail,
      TransactionState.Idle(),
      'paper',
    )
    expect(
      resolveAmbientFocusKey(
        activeSnap,
        makeLayout(['milestone-0', 'milestone-1', 'milestone-2']),
      ),
    ).toEqual(Option.some('milestone-1'))

    const completedDetail = modifyFields(testData.activeDetail, {
      storedStatus: () => CampaignStatus.Completed(),
    })
    const completedSnap = buildEscrowStageSnapshot(
      completedDetail,
      TransactionState.Idle(),
      'dark',
    )
    expect(
      resolveAmbientFocusKey(
        completedSnap,
        makeLayout(['milestone-0', 'milestone-1', 'milestone-2']),
      ),
    ).toEqual(Option.some('settlement'))
  })
})
