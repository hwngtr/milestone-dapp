import { Option } from 'effect'
import type { Html, HtmlBuilder } from 'foldkit/html'

import { MountHoldConfirm } from '../craft/tactile'
import { formatEthCompact, quorumPercent } from '../domain'
import { Message, type Message as MessageType } from '../message'
import {
  CopyFeedback,
  type FormError,
  type Milestone,
  type Model,
  TransactionIntent,
} from '../model'

type TransactionIntentValue = typeof TransactionIntent.Type
type MilestoneValue = typeof Milestone.Type

/** Converts a validated intent into a short user-facing action name. */
export const transactionIntentCopy = (intent: TransactionIntentValue): string =>
  TransactionIntent.match(intent, {
    CreateCampaign: () => 'Create campaign',
    Contribute: () => 'Contribute',
    Deliver: () => 'Deliver milestone',
    Object: () => 'Object to milestone',
    Release: () => 'Release milestone',
    Finalize: () => 'Finalize outcome',
    ClaimRefund: () => 'Claim refund',
    Withdraw: () => 'Withdraw creator credit',
  })

/** Shortens a transaction hash without changing its displayed value. */
export const shortHash = (hash: `0x${string}`): string =>
  `${hash.slice(0, 10)}…${hash.slice(-8)}`

/** Renders four 12px decorative corner brackets for sharp architectural frames. */
export const cornerBrackets = (
  h: HtmlBuilder<MessageType>,
): ReadonlyArray<Html> => [
  h.span([h.Class('corner-bracket cb-tl'), h.AriaHidden(true)]),
  h.span([h.Class('corner-bracket cb-tr'), h.AriaHidden(true)]),
  h.span([h.Class('corner-bracket cb-bl'), h.AriaHidden(true)]),
  h.span([h.Class('corner-bracket cb-br'), h.AriaHidden(true)]),
]

/** Returns the validation message for one form field. */
export const errorText = (
  maybeError: Option.Option<FormError>,
  field: FormError['field'],
): string =>
  Option.match(maybeError, {
    onNone: () => '',
    onSome: error => (error.field === field ? error.message : ''),
  })

/** Builds a consistent write button with an explicit disabled state. */
export const actionButton = (
  label: string,
  message: MessageType,
  disabled: boolean,
  h: HtmlBuilder<MessageType>,
  variant = '',
): Html =>
  h.button(
    [
      h.Class(`action-button ${variant}`.trim()),
      h.Type('button'),
      h.Disabled(disabled),
      h.OnClick(message),
    ],
    [label],
  )

/** Builds a copyable code pill with blur-dissolve confirmation feedback. */
export const copyableCode = (
  targetId: string,
  fullValue: string,
  displayValue: string,
  label: string,
  model: Model,
  h: HtmlBuilder<MessageType>,
): Html => {
  const maybeFeedback = Option.filter(
    model.copyFeedback,
    feedback => feedback.targetId === targetId,
  )
  const isCopied = Option.match(maybeFeedback, {
    onNone: () => false,
    onSome: feedback =>
      CopyFeedback.match(feedback, {
        Succeeded: () => true,
        Failed: () => false,
      }),
  })
  const maybeCopyError = Option.flatMap(maybeFeedback, feedback =>
    CopyFeedback.match(feedback, {
      Succeeded: () => Option.none(),
      Failed: ({ error }) => Option.some(error),
    }),
  )
  const ariaLabel = Option.match(maybeCopyError, {
    onNone: () => (isCopied ? `Copied ${label}` : `Copy ${label} ${fullValue}`),
    onSome: error => `Copy failed for ${label}. ${error.message}`,
  })
  return h.button(
    [
      h.Class('copy-pill'),
      h.Type('button'),
      h.Title(`Copy ${label}: ${fullValue}`),
      h.AriaLabel(ariaLabel),
      h.OnClick(
        Message.ClickedCopyValue({ targetId, value: fullValue, label }),
      ),
    ],
    [
      h.code([], [displayValue]),
      isCopied
        ? h.span(
            [h.Class('copy-pill-badge'), h.AriaLive('polite')],
            ['Copied ✓'],
          )
        : Option.match(maybeCopyError, {
            onNone: () =>
              h.span([h.Class('copy-pill-hint'), h.AriaHidden(true)], ['Copy']),
            onSome: () =>
              h.span(
                [h.Class('copy-pill-badge'), h.AriaLive('polite')],
                ['Copy failed. Select and copy manually.'],
              ),
          }),
    ],
  )
}

/** Builds a guarded destructive action button requiring a 1.2s pointer hold. */
export const holdActionButton = (
  label: string,
  holdHint: string,
  message: MessageType,
  disabled: boolean,
  h: HtmlBuilder<MessageType>,
  variant = '',
): Html =>
  h.button(
    [
      h.Class(`action-button hold-button ${variant}`.trim()),
      h.Type('button'),
      h.Disabled(disabled),
      h.AriaLabel(label),
      h.Title(holdHint),
      h.OnMount(MountHoldConfirm()),
      h.OnClick(message),
    ],
    [
      h.span([h.Class('hold-confirm-overlay'), h.AriaHidden(true)]),
      h.span([h.Class('hold-label')], [label]),
      h.span([h.Class('hold-hint'), h.AriaHidden(true)], ['Hold 1.2s']),
    ],
  )

/** Renders the objection quorum bar (with 50% threshold tick) and optional challenge-window elapsed rail. */
export const quorumMeterView = (
  milestone: MilestoneValue,
  h: HtmlBuilder<MessageType>,
  elapsedPercent?: number,
): Html => {
  const percent = quorumPercent(milestone.objectionWeight, milestone.quorum)
  return h.div(
    [h.Class('quorum-meter')],
    [
      elapsedPercent !== undefined
        ? h.div(
            [h.Class('window-elapsed-wrap')],
            [
              h.div(
                [
                  h.Class('window-elapsed-bar'),
                  h.Role('progressbar'),
                  h.AriaLabel('Challenge window elapsed'),
                  h.AriaValuemin(0),
                  h.AriaValuemax(100),
                  h.AriaValuenow(elapsedPercent),
                ],
                [
                  h.div([
                    h.Class('window-elapsed-fill'),
                    h.Style({ transform: `scaleX(${elapsedPercent / 100})` }),
                  ]),
                ],
              ),
              h.span(
                [h.Class('quorum-caption')],
                [`Window elapsed ${elapsedPercent}%`],
              ),
            ],
          )
        : h.empty,
      h.div(
        [
          h.Class('quorum-bar'),
          h.Role('progressbar'),
          h.AriaLabel('Objection quorum progress'),
          h.AriaValuemin(0),
          h.AriaValuemax(100),
          h.AriaValuenow(percent),
        ],
        [
          h.div([
            h.Class('quorum-bar-fill'),
            h.Style({ transform: `scaleX(${percent / 100})` }),
          ]),
          h.span([h.Class('quorum-threshold'), h.AriaHidden(true)]),
        ],
      ),
      h.p(
        [h.Class('quorum-caption')],
        [
          `${percent}% veto quorum · ${formatEthCompact(milestone.objectionWeight)} / ${formatEthCompact(milestone.quorum)} ETH`,
        ],
      ),
    ],
  )
}
