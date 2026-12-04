import { Array as EffectArray, Option } from 'effect'
import type { Html, HtmlBuilder } from 'foldkit/html'

import campaignSource from '../../../../contracts/Campaign.sol?raw'
import { formatEthCompact, proofStepOrder } from '../domain'
import { Message } from '../message'
import type { CampaignDetail, Model, ProofStepId } from '../model'

/** Syntax category produced by the deterministic Solidity line tokenizer. */
export type TokenKind =
  | 'keyword'
  | 'type'
  | 'fn'
  | 'number'
  | 'comment'
  | 'ident'
  | 'punct'
  | 'ws'

/** Single contiguous slice emitted by `tokenizeSolidityLine`. */
export interface SolidityToken {
  readonly kind: TokenKind
  readonly text: string
  readonly start: number
  readonly end: number
}

/** Visual highlight role assigned to a line within one proof step. */
export type ProofLineMark = 'focus' | 'danger' | 'context'

/** Single verified source line belonging to one proof step. */
export interface ProofLineSource {
  readonly lineNumber: number
  readonly text: string
  readonly mark: ProofLineMark
}

/** Metadata and verified Campaign.sol slice for one lifecycle proof step. */
export interface ProofStepSpec {
  readonly id: ProofStepId
  readonly stepNumber: number
  readonly title: string
  readonly signature: string
  readonly lineRange: string
  readonly startLine: number
  readonly endLine: number
  readonly summary: string
  readonly lines: ReadonlyArray<ProofLineSource>
}

/** Deduplicated line pool entry rendered across all proof steps while the drawer stays open. */
export interface PooledProofLine {
  readonly id: string
  readonly lineNumber: number
  readonly text: string
  readonly tokens: ReadonlyArray<SolidityToken>
  readonly marksByStep: ReadonlyMap<ProofStepId, ProofLineMark>
}

/** Single live state binding shown in the drawer invariant bar. */
export interface InvariantBinding {
  readonly label: string
  readonly value: string
}

const SOLIDITY_KEYWORDS: ReadonlySet<string> = new Set([
  'calldata',
  'contract',
  'else',
  'emit',
  'external',
  'false',
  'for',
  'function',
  'if',
  'import',
  'internal',
  'is',
  'mapping',
  'memory',
  'modifier',
  'payable',
  'pragma',
  'private',
  'public',
  'pure',
  'return',
  'returns',
  'revert',
  'solidity',
  'storage',
  'struct',
  'true',
  'view',
])

const SOLIDITY_TYPES: ReadonlySet<string> = new Set([
  'ICampaign',
  'Milestone',
  'MilestoneStatus',
  'Status',
  'address',
  'bool',
  'bytes',
  'bytes32',
  'int',
  'string',
  'uint',
  'uint256',
  'uint32',
  'uint40',
  'uint64',
  'uint8',
  'uint96',
])

const SOLIDITY_MODIFIERS: ReadonlySet<string> = new Set(['onlyCreator'])

const TOKEN_CLASS_BY_KIND: Readonly<Record<TokenKind, string>> = {
  keyword: 'tok-kw',
  type: 'tok-type',
  fn: 'tok-fn',
  number: 'tok-num',
  comment: 'tok-comment',
  ident: 'tok-ident',
  punct: 'tok-punct',
  ws: 'tok-ws',
}

/** Maps a `TokenKind` to the stylesheet class used inside `.proof-line`. */
export const tokenClassName = (kind: TokenKind): string =>
  TOKEN_CLASS_BY_KIND[kind]

const isUppercaseIdentifier = (word: string): boolean => {
  const first = word.charCodeAt(0)
  return first >= 65 && first <= 90
}

const isFollowedByCall = (source: string, nextIndex: number): boolean => {
  const rest = source.slice(nextIndex)
  return /^[ \t]*[({]/.test(rest)
}

const classifyIdentifier = (
  word: string,
  source: string,
  nextIndex: number,
): TokenKind => {
  if (SOLIDITY_KEYWORDS.has(word)) {
    return 'keyword'
  }
  if (SOLIDITY_TYPES.has(word)) {
    return 'type'
  }
  if (SOLIDITY_MODIFIERS.has(word) || isFollowedByCall(source, nextIndex)) {
    return 'fn'
  }
  if (isUppercaseIdentifier(word)) {
    return 'type'
  }
  return 'ident'
}

const findPunctuationEnd = (source: string, index: number): number => {
  if (index >= source.length) {
    return index
  }
  if (source.startsWith('//', index)) {
    return index
  }
  const rest = source.slice(index)
  if (/^[ \tA-Za-z0-9_"]/.test(rest)) {
    return index
  }
  return findPunctuationEnd(source, index + 1)
}

const scanSolidityTokens = (
  source: string,
  index: number,
  acc: ReadonlyArray<SolidityToken>,
): ReadonlyArray<SolidityToken> => {
  if (index >= source.length) {
    return acc
  }
  if (source.startsWith('//', index)) {
    return EffectArray.append(acc, {
      kind: 'comment',
      text: source.slice(index),
      start: index,
      end: source.length,
    })
  }
  const rest = source.slice(index)
  const wsMatch = /^[ \t]+/.exec(rest)
  if (wsMatch !== null) {
    const text = wsMatch[0]
    const end = index + text.length
    return scanSolidityTokens(
      source,
      end,
      EffectArray.append(acc, { kind: 'ws', text, start: index, end }),
    )
  }
  const stringMatch = /^"[^"]*"/.exec(rest)
  if (stringMatch !== null) {
    const text = stringMatch[0]
    const end = index + text.length
    return scanSolidityTokens(
      source,
      end,
      EffectArray.append(acc, { kind: 'punct', text, start: index, end }),
    )
  }
  const numberMatch = /^(?:0x[0-9a-fA-F_]+|\d[\d_]*)/.exec(rest)
  if (numberMatch !== null) {
    const text = numberMatch[0]
    const end = index + text.length
    return scanSolidityTokens(
      source,
      end,
      EffectArray.append(acc, { kind: 'number', text, start: index, end }),
    )
  }
  const identMatch = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest)
  if (identMatch !== null) {
    const text = identMatch[0]
    const end = index + text.length
    const kind = classifyIdentifier(text, source, end)
    return scanSolidityTokens(
      source,
      end,
      EffectArray.append(acc, { kind, text, start: index, end }),
    )
  }
  const scannedEnd = findPunctuationEnd(source, index + 1)
  const end = scannedEnd > index ? scannedEnd : index + 1
  return scanSolidityTokens(
    source,
    end,
    EffectArray.append(acc, {
      kind: 'punct',
      text: source.slice(index, end),
      start: index,
      end,
    }),
  )
}

/**
 * Tokenizes a complete Solidity source line into contiguous non-overlapping spans
 * whose concatenated `text` equals `source`.
 */
export const tokenizeSolidityLine = (
  source: string,
): ReadonlyArray<SolidityToken> => scanSolidityTokens(source, 0, [])

const sourceLines = campaignSource.split('\n')

interface ProofStepDefinition {
  readonly id: ProofStepId
  readonly stepNumber: number
  readonly title: string
  readonly signature: string
  readonly startLine: number
  readonly endLine: number
  readonly summary: string
  readonly focusLines: ReadonlyArray<number>
  readonly dangerLines: ReadonlyArray<number>
}

const buildProofStep = (definition: ProofStepDefinition): ProofStepSpec => ({
  id: definition.id,
  stepNumber: definition.stepNumber,
  title: definition.title,
  signature: definition.signature,
  startLine: definition.startLine,
  endLine: definition.endLine,
  lineRange: `Campaign.sol:${definition.startLine}-${definition.endLine}`,
  summary: definition.summary,
  lines: Array.from(
    { length: definition.endLine - definition.startLine + 1 },
    (_, index) => {
      const lineNumber = definition.startLine + index
      const text = sourceLines[lineNumber - 1]
      if (text === undefined) {
        throw new Error(`Campaign.sol line ${lineNumber} is missing`)
      }
      const mark: ProofLineMark = definition.dangerLines.includes(lineNumber)
        ? 'danger'
        : definition.focusLines.includes(lineNumber)
          ? 'focus'
          : 'context'
      return { lineNumber, text, mark }
    },
  ),
})

const CONTRIBUTE_STEP = buildProofStep({
  id: 'contribute',
  stepNumber: 1,
  title: 'Bounded contributions',
  signature: 'contribute() external payable',
  startLine: 88,
  endLine: 96,
  summary:
    'Caps totalRaised at goal (GoalAlreadyReached), records contributionOf[msg.sender], and exposes no privileged withdrawal.',
  focusLines: [93, 94],
  dangerLines: [90, 91],
})

const SYNC_STEP = buildProofStep({
  id: 'sync',
  stepNumber: 2,
  title: 'Lazy deadline transition',
  signature: 'finalizeOutcome() / _sync()',
  startLine: 204,
  endLine: 224,
  summary:
    'Lazy _sync() resolves deadline once: goal met enters Active; shortfall enters irreversible Failed (INV-6).',
  focusLines: [209, 210, 211, 213, 214, 215, 221],
  dangerLines: [218, 219],
})

const DELIVER_STEP = buildProofStep({
  id: 'deliver',
  stepNumber: 3,
  title: 'Creator delivery attestation',
  signature: 'deliver(uint8 milestoneId, bytes32 evidenceHash)',
  startLine: 103,
  endLine: 114,
  summary:
    'Gated by onlyCreator; mutates the 1-slot packed Milestone and anchors evidenceHash in MilestoneDelivered.',
  focusLines: [103, 107, 111, 112, 113],
  dangerLines: [109],
})

const OBJECT_STEP = buildProofStep({
  id: 'object',
  stepNumber: 4,
  title: 'Majority quorum veto',
  signature: 'object(uint8 milestoneId)',
  startLine: 122,
  endLine: 141,
  summary:
    'Blunt majority quorum m.objectionWeight > totalRaised / 2 vetoes the milestone and immediately cancels the campaign.',
  focusLines: [129, 133],
  dangerLines: [128, 135, 136, 137, 138, 139],
})

const RELEASE_STEP = buildProofStep({
  id: 'release',
  stepNumber: 5,
  title: 'Permissionless milestone release',
  signature: 'release(uint8 milestoneId)',
  startLine: 146,
  endLine: 166,
  summary:
    'Permissionless release() unlocks after deliveredAt + challengeWindow (INV-7); creation deposit returns on Completed (T6).',
  focusLines: [146, 155, 156, 160, 161, 162, 163, 164],
  dangerLines: [153],
})

const PAYOUT_STEP = buildProofStep({
  id: 'payout',
  stepNumber: 6,
  title: 'CEI refunds and pull withdrawals',
  signature: 'claimRefund() / withdraw()',
  startLine: 172,
  endLine: 198,
  summary:
    'Checks-Effects-Interactions zeroes contributionOf[msg.sender] before ETH transfer in claimRefund() (T1). Creator credit stays escrowed until Completed so later vetoes remain fully refundable.',
  focusLines: [177, 179, 180, 181, 183, 190, 191, 192, 194, 195, 196],
  dangerLines: [175, 184, 193, 197],
})

/** Verified Campaign.sol proof specifications keyed by `ProofStepId`. */
export const PROOF_STEPS_BY_ID: Readonly<Record<ProofStepId, ProofStepSpec>> = {
  contribute: CONTRIBUTE_STEP,
  sync: SYNC_STEP,
  deliver: DELIVER_STEP,
  object: OBJECT_STEP,
  release: RELEASE_STEP,
  payout: PAYOUT_STEP,
}

const lineIdFor = (lineNumber: number): string => `L${lineNumber}`

const compileProofLinePool = (): ReadonlyArray<PooledProofLine> => {
  const entries = new Map<
    string,
    {
      readonly id: string
      readonly lineNumber: number
      readonly text: string
      readonly tokens: ReadonlyArray<SolidityToken>
      readonly marksByStep: Map<ProofStepId, ProofLineMark>
    }
  >()

  const stepSpecs = EffectArray.map(
    proofStepOrder,
    stepId => PROOF_STEPS_BY_ID[stepId],
  )
  const flattened = EffectArray.flatMap(stepSpecs, spec =>
    EffectArray.map(spec.lines, line => ({ stepId: spec.id, line })),
  )

  EffectArray.forEach(flattened, ({ stepId, line }) => {
    const id = lineIdFor(line.lineNumber)
    const existing = entries.get(id)
    if (existing !== undefined) {
      existing.marksByStep.set(stepId, line.mark)
      return
    }
    const marksByStep = new Map<ProofStepId, ProofLineMark>()
    marksByStep.set(stepId, line.mark)
    entries.set(id, {
      id,
      lineNumber: line.lineNumber,
      text: line.text,
      tokens: tokenizeSolidityLine(line.text),
      marksByStep,
    })
  })

  return Array.from(entries.values())
    .slice()
    .sort((left, right) => left.lineNumber - right.lineNumber)
}

/**
 * Deduplicated line pool compiled once at module initialization.
 * Every line stays mounted while the drawer switches proof steps and toggles CSS state classes.
 */
export const PROOF_LINE_POOL: ReadonlyArray<PooledProofLine> =
  compileProofLinePool()

/** Formats live Campaign.sol invariant bindings from optional selected detail. */
export const invariantSummaryItems = (
  maybeDetail: Option.Option<CampaignDetail>,
): ReadonlyArray<InvariantBinding> =>
  Option.match(maybeDetail, {
    onNone: () => [
      { label: 'totalRaised', value: '—' },
      { label: 'quorum', value: '—' },
      { label: 'lockedDeposit', value: '—' },
      { label: 'creatorWithdrawableAmount', value: '—' },
    ],
    onSome: detail => {
      const quorum = Option.match(EffectArray.head(detail.milestones), {
        onNone: () => detail.totalRaised / 2n + 1n,
        onSome: milestone => milestone.quorum,
      })
      return [
        {
          label: 'totalRaised',
          value: `${formatEthCompact(detail.totalRaised)} ETH`,
        },
        { label: 'quorum', value: `${formatEthCompact(quorum)} ETH` },
        {
          label: 'lockedDeposit',
          value: `${formatEthCompact(detail.lockedDeposit)} ETH`,
        },
        {
          label: 'creatorWithdrawableAmount',
          value: `${formatEthCompact(detail.creatorWithdrawableAmount)} ETH`,
        },
      ]
    },
  })

const stepSquareButton = (
  stepId: ProofStepId,
  stepIndex: number,
  activeIndex: number,
  h: HtmlBuilder<Message>,
): Html => {
  const spec = PROOF_STEPS_BY_ID[stepId]
  const isActive = stepIndex === activeIndex
  const isPassed = stepIndex < activeIndex
  const stateClass = isActive ? ' is-active' : isPassed ? ' is-passed' : ''

  return h.keyed('button')(stepId, [
    h.Class(`proof-step-square${stateClass}`),
    h.Type('button'),
    h.Title(`Step ${stepIndex + 1}: ${spec.signature}`),
    h.AriaLabel(`Step ${stepIndex + 1}: ${spec.title}`),
    h.AriaPressed(isActive ? 'true' : 'false'),
    h.DataAttribute('step', stepId),
    h.OnClick(Message.SelectedProofStep({ step: stepId })),
  ])
}

const proofLineView = (
  line: PooledProofLine,
  activeStep: ProofStepId,
  h: HtmlBuilder<Message>,
): Html => {
  const mark = line.marksByStep.get(activeStep)
  const isVisible = mark !== undefined
  const markClass =
    mark === 'focus'
      ? 'is-visible is-marked'
      : mark === 'danger'
        ? 'is-visible is-marked-danger'
        : mark === 'context'
          ? 'is-visible is-dimmed'
          : 'is-hidden'

  const lineAttributes = isVisible
    ? [
        h.Class(`proof-line ${markClass}`),
        h.DataAttribute('line-id', line.id),
        h.DataAttribute('line-number', String(line.lineNumber)),
      ]
    : [
        h.Class('proof-line is-hidden'),
        h.DataAttribute('line-id', line.id),
        h.DataAttribute('line-number', String(line.lineNumber)),
        h.DataAttribute('measure-exclude', 'true'),
        h.AriaHidden(true),
      ]

  const codeChildren: ReadonlyArray<Html> = EffectArray.isReadonlyArrayEmpty(
    line.tokens,
  )
    ? [h.span([h.Class('tok-ws')], [' '])]
    : EffectArray.map(line.tokens, token =>
        h.keyed('span')(
          `${line.id}:${token.start}`,
          [h.Class(tokenClassName(token.kind))],
          [token.text],
        ),
      )

  return h.keyed('div')(line.id, lineAttributes, [
    h.span(
      [h.Class('proof-line-num'), h.AriaHidden(true)],
      [String(line.lineNumber).padStart(3, ' ')],
    ),
    h.code([h.Class('proof-line-code')], [...codeChildren]),
  ])
}

const invariantBindingView = (
  item: InvariantBinding,
  h: HtmlBuilder<Message>,
): Html =>
  h.keyed('div')(
    item.label,
    [h.Class('proof-invariant-item')],
    [
      h.dt([h.Class('proof-invariant-key')], [item.label]),
      h.dd([h.Class('proof-invariant-val')], [item.value]),
    ],
  )

/**
 * Renders the animated `Campaign.sol` Contract Proof Drawer using a deduplicated line pool.
 * The pool persists across proof steps. Returns `h.empty` when closed so hidden buttons and source
 * identifiers stay out of the accessibility tree until opened.
 */
export const contractProofDrawerView = (
  model: Model,
  maybeDetail: Option.Option<CampaignDetail>,
  h: HtmlBuilder<Message>,
): Html => {
  if (!model.proofDrawerOpen) {
    return h.empty
  }

  const activeSpec = PROOF_STEPS_BY_ID[model.proofStep]
  const rawIndex = proofStepOrder.indexOf(model.proofStep)
  const activeIndex = rawIndex === -1 ? 0 : rawIndex
  const invariants = invariantSummaryItems(maybeDetail)

  return h.section(
    [
      h.Class('proof-drawer is-open'),
      h.AriaLabel('Campaign.sol contract proof drawer'),
    ],
    [
      h.span([h.Class('corner-bracket cb-tl'), h.AriaHidden(true)]),
      h.span([h.Class('corner-bracket cb-tr'), h.AriaHidden(true)]),
      h.span([h.Class('corner-bracket cb-bl'), h.AriaHidden(true)]),
      h.span([h.Class('corner-bracket cb-br'), h.AriaHidden(true)]),
      h.header(
        [h.Class('proof-drawer-header')],
        [
          h.div(
            [h.Class('proof-drawer-meta')],
            [
              h.span(
                [h.Class('proof-step-counter')],
                [`Step ${activeIndex + 1}/${proofStepOrder.length}`],
              ),
              h.code([h.Class('proof-signature')], [activeSpec.signature]),
              h.span([h.Class('proof-line-range')], [activeSpec.lineRange]),
            ],
          ),
          h.div(
            [h.Class('proof-drawer-controls')],
            [
              h.div(
                [
                  h.Class('proof-step-squares'),
                  h.Role('group'),
                  h.AriaLabel('Proof lifecycle steps'),
                ],
                EffectArray.map(proofStepOrder, (stepId, stepIndex) =>
                  stepSquareButton(stepId, stepIndex, activeIndex, h),
                ),
              ),
              h.div(
                [h.Class('proof-step-nav')],
                [
                  h.button(
                    [
                      h.Class('action-button button-quiet proof-step-btn'),
                      h.Type('button'),
                      h.AriaLabel('Previous proof step'),
                      h.Title('Previous step ['),
                      h.Disabled(activeIndex <= 0),
                      h.OnClick(Message.SteppedProof({ delta: -1 })),
                    ],
                    ['['],
                  ),
                  h.button(
                    [
                      h.Class('action-button button-quiet proof-step-btn'),
                      h.Type('button'),
                      h.AriaLabel('Next proof step'),
                      h.Title('Next step ]'),
                      h.Disabled(activeIndex >= proofStepOrder.length - 1),
                      h.OnClick(Message.SteppedProof({ delta: 1 })),
                    ],
                    [']'],
                  ),
                  h.button(
                    [
                      h.Class('action-button button-quiet proof-close'),
                      h.Type('button'),
                      h.AriaLabel('Close contract proof drawer'),
                      h.OnClick(Message.ToggledProofDrawer()),
                    ],
                    ['Close'],
                  ),
                ],
              ),
            ],
          ),
        ],
      ),
      h.p([h.Class('proof-step-summary')], [activeSpec.summary]),
      h.dl(
        [
          h.Class('proof-invariant-bar'),
          h.AriaLabel('Live invariant bindings'),
        ],
        EffectArray.map(invariants, item => invariantBindingView(item, h)),
      ),
      h.div(
        [
          h.Class('proof-code'),
          h.Role('region'),
          h.AriaLabel('Campaign.sol source snippet'),
        ],
        EffectArray.map(PROOF_LINE_POOL, line =>
          proofLineView(line, model.proofStep, h),
        ),
      ),
    ],
  )
}
