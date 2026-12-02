import { Option } from 'effect'
import {
  all,
  click,
  expectAll,
  given,
  role,
  scene,
  expect as sceneExpect,
  selector,
  text,
} from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, expect, test } from 'vitest'

import campaignSource from '../../../../contracts/Campaign.sol?raw'
import { proofStepOrder } from '../domain'
import { update } from '../main'
import { CampaignDetail, Milestone, MilestoneStatus } from '../model'
import { testData } from '../test-fixtures'
import {
  PROOF_LINE_POOL,
  PROOF_STEPS_BY_ID,
  contractProofDrawerView,
  invariantSummaryItems,
  tokenClassName,
  tokenizeSolidityLine,
} from './contract-proof'

describe('contract proof pool & step specs', () => {
  test('models all 6 lifecycle steps in proofStepOrder with verified Campaign.sol line ranges', () => {
    expect(proofStepOrder).toEqual([
      'contribute',
      'sync',
      'deliver',
      'object',
      'release',
      'payout',
    ])

    const expectedRanges = [
      {
        id: 'contribute',
        start: 88,
        end: 96,
        range: 'Campaign.sol:88-96',
        anchor: 'function contribute() external payable {',
      },
      {
        id: 'sync',
        start: 204,
        end: 224,
        range: 'Campaign.sol:204-224',
        anchor: 'function finalizeOutcome() external {',
      },
      {
        id: 'deliver',
        start: 103,
        end: 114,
        range: 'Campaign.sol:103-114',
        anchor:
          'function deliver(uint8 milestoneId, bytes32 evidenceHash) external onlyCreator {',
      },
      {
        id: 'object',
        start: 122,
        end: 141,
        range: 'Campaign.sol:122-141',
        anchor: 'function object(uint8 milestoneId) external {',
      },
      {
        id: 'release',
        start: 146,
        end: 166,
        range: 'Campaign.sol:146-166',
        anchor: 'function release(uint8 milestoneId) external {',
      },
      {
        id: 'payout',
        start: 172,
        end: 198,
        range: 'Campaign.sol:172-198',
        anchor: 'function claimRefund() external {',
      },
    ]

    for (const expected of expectedRanges) {
      const stepId = proofStepOrder.find(id => id === expected.id)
      expect(stepId).toBe(expected.id)
      if (stepId !== undefined) {
        const spec = PROOF_STEPS_BY_ID[stepId]
        expect(spec.startLine).toBe(expected.start)
        expect(spec.endLine).toBe(expected.end)
        expect(spec.lineRange).toBe(expected.range)
        expect(spec.lines.length).toBe(expected.end - expected.start + 1)
        expect(spec.lines[0]?.lineNumber).toBe(expected.start)
        expect(spec.lines[0]?.text.trim()).toBe(expected.anchor)
        expect(spec.lines[spec.lines.length - 1]?.lineNumber).toBe(expected.end)
        expect(spec.lines[spec.lines.length - 1]?.text.trim()).toBe('}')
      }
    }
  })

  test('reads every displayed proof line from the current Campaign.sol source', () => {
    const sourceLines = campaignSource.split('\n')
    for (const stepId of proofStepOrder) {
      const spec = PROOF_STEPS_BY_ID[stepId]
      for (const line of spec.lines) {
        expect(line.text).toBe(sourceLines[line.lineNumber - 1])
      }
    }
  })

  test('compiles a persistent proof-step pool with unique stable line IDs', () => {
    const ids = PROOF_LINE_POOL.map(line => line.id)
    expect(new Set(ids).size).toBe(PROOF_LINE_POOL.length)
    expect(PROOF_LINE_POOL.length).toBe(110)

    for (const [index, line] of PROOF_LINE_POOL.entries()) {
      expect(line.id).toBe(`L${line.lineNumber}`)
      if (index > 0) {
        const previous = PROOF_LINE_POOL[index - 1]
        if (previous !== undefined) {
          expect(line.lineNumber).toBeGreaterThan(previous.lineNumber)
        }
      }
    }
  })
})

describe('tokenizeSolidityLine', () => {
  test('round-trips every pooled Campaign.sol line exactly with contiguous spans', () => {
    for (const line of PROOF_LINE_POOL) {
      const tokens = tokenizeSolidityLine(line.text)
      const reconstructed = tokens.map(token => token.text).join('')
      expect(reconstructed).toBe(line.text)

      let cursor = 0
      for (const token of tokens) {
        expect(token.start).toBe(cursor)
        expect(token.end).toBeGreaterThan(token.start)
        expect(line.text.slice(token.start, token.end)).toBe(token.text)
        expect(tokenClassName(token.kind)).toMatch(/^tok-/)
        cursor = token.end
      }
      expect(cursor).toBe(line.text.length)
    }
  })

  test('classifies keywords, types, functions, numbers, comments, identifiers, and empty lines', () => {
    expect(tokenizeSolidityLine('')).toEqual([])

    const line =
      '    if (m.objectionWeight > totalRaised / 2) revert GoalAlreadyReached(); // veto'
    const tokens = tokenizeSolidityLine(line)
    expect(tokens.map(token => token.text).join('')).toBe(line)
    expect(tokens.some(t => t.kind === 'ws' && t.text === '    ')).toBe(true)
    expect(tokens.some(t => t.kind === 'keyword' && t.text === 'if')).toBe(true)
    expect(tokens.some(t => t.kind === 'keyword' && t.text === 'revert')).toBe(
      true,
    )
    expect(tokens.some(t => t.kind === 'number' && t.text === '2')).toBe(true)
    expect(
      tokens.some(t => t.kind === 'fn' && t.text === 'GoalAlreadyReached'),
    ).toBe(true)
    expect(tokens.some(t => t.kind === 'comment' && t.text === '// veto')).toBe(
      true,
    )
    expect(
      tokens.some(t => t.kind === 'ident' && t.text === 'totalRaised'),
    ).toBe(true)

    const callLine = '(bool ok,) = msg.sender.call{value: amount}("");'
    const callTokens = tokenizeSolidityLine(callLine)
    expect(callTokens.map(token => token.text).join('')).toBe(callLine)
    expect(callTokens.some(t => t.kind === 'type' && t.text === 'bool')).toBe(
      true,
    )
    expect(callTokens.some(t => t.kind === 'fn' && t.text === 'call')).toBe(
      true,
    )

    const tightComment = 'x++;//comment'
    const tightTokens = tokenizeSolidityLine(tightComment)
    expect(tightTokens.map(token => token.text).join('')).toBe(tightComment)
    expect(
      tightTokens.some(t => t.kind === 'comment' && t.text === '//comment'),
    ).toBe(true)

    expect(tokenClassName('keyword')).toBe('tok-kw')
    expect(tokenClassName('number')).toBe('tok-num')
    expect(tokenClassName('type')).toBe('tok-type')
    expect(tokenClassName('fn')).toBe('tok-fn')
    expect(tokenClassName('comment')).toBe('tok-comment')
    expect(tokenClassName('punct')).toBe('tok-punct')
  })
})

describe('invariantSummaryItems', () => {
  test('renders fallback placeholders when no campaign detail is selected', () => {
    expect(invariantSummaryItems(Option.none())).toEqual([
      { label: 'totalRaised', value: '—' },
      { label: 'quorum', value: '—' },
      { label: 'lockedDeposit', value: '—' },
      { label: 'creatorWithdrawableAmount', value: '—' },
    ])
  })

  test('formats live detail invariants with formatEthCompact', () => {
    const detail = CampaignDetail.make({
      summary: testData.activeDetail.summary,
      storedStatus: testData.activeDetail.storedStatus,
      totalRaised: 10_000_000_000_000_000_000n,
      challengeWindow: testData.activeDetail.challengeWindow,
      lockedDeposit: 100_000_000_000_000_000n,
      donorContribution: 1_000_000_000_000_000_000n,
      creatorWithdrawableAmount: 2_500_000_000_000_000_000n,
      chainTimestamp: testData.activeDetail.chainTimestamp,
      milestones: [
        Milestone.make({
          id: 0,
          amount: 10_000_000_000_000_000_000n,
          status: MilestoneStatus.Pending(),
          deliveredAt: 0n,
          windowEndsAt: 0n,
          objectionWeight: 0n,
          quorum: 5_010_000_000_000_000_000n,
          maybeEvidenceHash: Option.none(),
          donorObjected: false,
        }),
      ],
      activity: [],
    })

    expect(invariantSummaryItems(Option.some(detail))).toEqual([
      { label: 'totalRaised', value: '10 ETH' },
      { label: 'quorum', value: '5.01 ETH' },
      { label: 'lockedDeposit', value: '0.1 ETH' },
      { label: 'creatorWithdrawableAmount', value: '2.5 ETH' },
    ])
  })
})

describe('contractProofDrawerView', () => {
  const drawerView = (
    model: typeof testData.initialModel,
    h: Parameters<typeof contractProofDrawerView>[2],
  ) =>
    h.div(
      [],
      [contractProofDrawerView(model, Option.some(testData.activeDetail), h)],
    )

  const emptyDetailDrawerView = (
    model: typeof testData.initialModel,
    h: Parameters<typeof contractProofDrawerView>[2],
  ) => h.div([], [contractProofDrawerView(model, Option.none(), h)])

  test('stays absent when closed and mounts the full never-unmount pool when open', () => {
    scene(
      { update, view: drawerView },
      given(testData.initialModel),
      sceneExpect(selector('.proof-drawer')).toBeAbsent(),
    )

    const openModel = modifyFields(testData.initialModel, {
      proofDrawerOpen: () => true,
      proofStep: () => 'contribute',
    })

    scene(
      { update, view: drawerView },
      given(openModel),
      sceneExpect(selector('.proof-drawer')).toExist(),
      sceneExpect(text('Step 1/6')).toExist(),
      sceneExpect(text('Campaign.sol:88-96')).toExist(),
      sceneExpect(text('contribute() external payable')).toExist(),
      sceneExpect(text('10 ETH')).toExist(),
      sceneExpect(text('5 ETH')).toExist(),
      sceneExpect(text('0.1 ETH')).toExist(),
      sceneExpect(
        role('button', { name: 'Previous proof step' }),
      ).toBeDisabled(),
      sceneExpect(role('button', { name: 'Next proof step' })).toBeEnabled(),
      expectAll(all.selector('.proof-line')).toHaveCount(
        PROOF_LINE_POOL.length,
      ),
      expectAll(all.selector('.proof-line.is-visible')).toHaveCount(9),
      expectAll(all.selector('.proof-line.is-hidden')).toHaveCount(
        PROOF_LINE_POOL.length - 9,
      ),
      sceneExpect(selector('.proof-line[data-line-id="L91"]')).toHaveClass(
        'is-marked-danger',
      ),
      sceneExpect(selector('.proof-line[data-line-id="L94"]')).toHaveClass(
        'is-marked',
      ),
      sceneExpect(selector('.proof-line[data-line-id="L135"]')).toHaveAttr(
        'data-measure-exclude',
        'true',
      ),
      sceneExpect(selector('.proof-line[data-line-id="L135"]')).toHaveAttr(
        'aria-hidden',
        'true',
      ),
      click(role('button', { name: 'Next proof step' })),
      sceneExpect(text('Step 2/6')).toExist(),
      sceneExpect(text('Campaign.sol:204-224')).toExist(),
      expectAll(all.selector('.proof-line')).toHaveCount(
        PROOF_LINE_POOL.length,
      ),
      expectAll(all.selector('.proof-line.is-visible')).toHaveCount(21),
      click(role('button', { name: 'Previous proof step' })),
      sceneExpect(text('Step 1/6')).toExist(),
      expectAll(all.selector('.proof-line')).toHaveCount(
        PROOF_LINE_POOL.length,
      ),
      click(role('button', { name: 'Step 4: Majority quorum veto' })),
      sceneExpect(text('Step 4/6')).toExist(),
      sceneExpect(text('Campaign.sol:122-141')).toExist(),
      expectAll(all.selector('.proof-line')).toHaveCount(
        PROOF_LINE_POOL.length,
      ),
      expectAll(all.selector('.proof-line.is-visible')).toHaveCount(20),
      sceneExpect(selector('.proof-line[data-line-id="L135"]')).toHaveClass(
        'is-marked-danger',
      ),
      click(
        role('button', { name: 'Step 6: CEI refunds and pull withdrawals' }),
      ),
      sceneExpect(text('Step 6/6')).toExist(),
      sceneExpect(text('Campaign.sol:172-198')).toExist(),
      sceneExpect(role('button', { name: 'Next proof step' })).toBeDisabled(),
      expectAll(all.selector('.proof-line')).toHaveCount(
        PROOF_LINE_POOL.length,
      ),
      expectAll(all.selector('.proof-line.is-visible')).toHaveCount(27),
      click(role('button', { name: 'Close contract proof drawer' })),
      sceneExpect(selector('.proof-drawer')).toBeAbsent(),
    )

    scene(
      { update, view: emptyDetailDrawerView },
      given(openModel),
      sceneExpect(selector('.proof-drawer')).toExist(),
      sceneExpect(text('totalRaised')).toExist(),
      expectAll(all.text('—')).toHaveCount(4),
    )
  })
})
