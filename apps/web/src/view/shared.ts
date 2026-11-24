import { Option } from 'effect'
import type { Html, HtmlBuilder } from 'foldkit/html'

import type { Message as MessageType } from '../message'
import { type FormError, TransactionIntent } from '../model'

type TransactionIntentValue = typeof TransactionIntent.Type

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
