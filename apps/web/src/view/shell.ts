import type { Html, HtmlBuilder } from 'foldkit/html'

import { keycapView, shortcutsModalView } from '../craft/tactile'
import { isWriteLocked, shortAddress } from '../domain'
import { Message, type Message as MessageType } from '../message'
import { type Model, TransactionState, WalletState } from '../model'
import {
  actionButton,
  copyableCode,
  shortHash,
  transactionIntentCopy,
} from './shared'

type TrackStepState = 'pending' | 'active' | 'done' | 'warn' | 'failed'

const trackStep = (
  label: string,
  state: TrackStepState,
  h: HtmlBuilder<MessageType>,
): Html =>
  h.span(
    [h.Class(`tx-step tx-step-${state}`)],
    [h.span([h.Class('tx-step-dot'), h.AriaHidden(true)]), h.span([], [label])],
  )

const transactionTrack = (
  states: readonly [TrackStepState, TrackStepState, TrackStepState],
  h: HtmlBuilder<MessageType>,
): Html =>
  h.div(
    [h.Class('tx-track'), h.AriaHidden(true)],
    [
      trackStep('Sign', states[0], h),
      h.span([
        h.Class(
          `tx-track-line ${states[0] === 'done' ? 'tx-track-line-done' : ''}`.trim(),
        ),
      ]),
      trackStep('Broadcast', states[1], h),
      h.span([
        h.Class(
          `tx-track-line ${states[1] === 'done' ? 'tx-track-line-done' : ''}`.trim(),
        ),
      ]),
      trackStep('Confirm', states[2], h),
    ],
  )

const walletPanel = (model: Model, h: HtmlBuilder<MessageType>): Html => {
  const locked = isWriteLocked(model.transaction)
  return h.div(
    [h.Class('wallet-panel')],
    [
      h.span(
        [h.Class('network-badge')],
        [`${model.networkName} / ${model.expectedChainId}`],
      ),
      WalletState.match(model.wallet, {
        Disconnected: () =>
          actionButton(
            'Connect wallet',
            Message.ClickedConnectWallet(),
            locked,
            h,
            'button-light',
          ),
        Connecting: () =>
          h.p(
            [h.Class('wallet-state'), h.Role('status')],
            ['Connecting wallet…'],
          ),
        Connected: ({ account }) =>
          h.div(
            [h.Class('wallet-identity')],
            [
              h.span([h.Class('wallet-state')], ['Connected']),
              copyableCode(
                'wallet-account',
                account,
                shortAddress(account),
                'wallet address',
                model,
                h,
              ),
            ],
          ),
        WrongNetwork: ({ account, chainId }) =>
          h.div(
            [h.Class('wallet-identity wallet-wrong')],
            [
              h.span([], [`Wrong network ${chainId}`]),
              copyableCode(
                'wallet-wrong-account',
                account,
                shortAddress(account),
                'wallet address',
                model,
                h,
              ),
              actionButton(
                'Switch network',
                Message.ClickedSwitchNetwork(),
                locked,
                h,
                'button-orange',
              ),
            ],
          ),
        Failed: ({ error }) =>
          h.div(
            [h.Class('wallet-identity wallet-failed'), h.Role('alert')],
            [
              h.span([], [error.message]),
              actionButton(
                'Retry wallet connection',
                Message.ClickedConnectWallet(),
                locked,
                h,
                'button-light',
              ),
            ],
          ),
      }),
    ],
  )
}

/** Renders the wrong-network warning and its network-switch action. */
export const wrongNetworkBanner = (
  model: Model,
  h: HtmlBuilder<MessageType>,
): Html =>
  WalletState.match(model.wallet, {
    Disconnected: () => h.empty,
    Connecting: () => h.empty,
    Connected: () => h.empty,
    WrongNetwork: () =>
      h.div(
        [h.Class('network-warning'), h.Role('alert')],
        [
          h.p(
            [],
            [
              `This app reads ${model.networkName}. Switch MetaMask to chain ${model.expectedChainId} to submit a transaction.`,
            ],
          ),
          actionButton(
            'Switch to configured network',
            Message.ClickedSwitchNetwork(),
            isWriteLocked(model.transaction),
            h,
            'button-orange',
          ),
        ],
      ),
    Failed: () => h.empty,
  })

const mastheadActions = (model: Model, h: HtmlBuilder<MessageType>): Html =>
  h.div(
    [h.Class('masthead-actions')],
    [
      h.button(
        [
          h.Class('keycap-button'),
          h.Type('button'),
          h.AriaLabel(
            model.theme === 'dark'
              ? 'Switch to warm paper theme'
              : 'Switch to Effect dark theme',
          ),
          h.AriaPressed(String(model.theme === 'paper')),
          h.Title('Toggle theme (T)'),
          h.OnClick(Message.ToggledTheme()),
        ],
        [
          keycapView('T', h),
          h.span([], [model.theme === 'dark' ? 'Dark' : 'Paper']),
        ],
      ),
      h.button(
        [
          h.Class('keycap-button'),
          h.Type('button'),
          h.AriaLabel(
            model.audioEnabled ? 'Mute audio cues' : 'Unmute audio cues',
          ),
          h.AriaPressed(String(model.audioEnabled)),
          h.Title('Toggle sound cues (M)'),
          h.OnClick(Message.ToggledAudio()),
        ],
        [
          keycapView('M', h),
          h.span([], [model.audioEnabled ? 'Audio' : 'Muted']),
        ],
      ),
      h.button(
        [
          h.Class('keycap-button'),
          h.Type('button'),
          h.AriaLabel(`Cycle motion preference, currently ${model.motion}`),
          h.AriaPressed(String(model.motion === 'full')),
          h.Title('Cycle motion: Auto / Full / Reduced (V)'),
          h.OnClick(Message.CycledMotion()),
        ],
        [
          keycapView('V', h),
          h.span(
            [],
            [
              model.motion === 'full'
                ? 'Motion: Full'
                : model.motion === 'reduced'
                  ? 'Motion: Reduced'
                  : 'Motion: Auto',
            ],
          ),
        ],
      ),
      h.button(
        [
          h.Class('keycap-button'),
          h.Type('button'),
          h.AriaLabel('Keyboard shortcuts'),
          h.AriaPressed(String(model.shortcutsOpen)),
          h.Title('Show shortcuts (?)'),
          h.OnClick(Message.ToggledShortcuts()),
        ],
        [keycapView('?', h), h.span([], ['Keys'])],
      ),
    ],
  )

/** Renders the masthead, network identity, and wallet controls. */
export const mastheadView = (model: Model, h: HtmlBuilder<MessageType>): Html =>
  h.header(
    [h.Class('masthead')],
    [
      h.div(
        [h.Class('brand-lockup')],
        [
          h.button(
            [
              h.Class('wordmark'),
              h.Type('button'),
              h.AriaLabel('Milestone home, campaign ledger'),
              h.Title('Return to campaign ledger'),
              h.OnClick(Message.ClickedCloseCampaign()),
            ],
            [
              h.img([
                h.Class('brand-mark'),
                h.Src('/riso/milestone-mark.svg'),
                h.Alt(''),
                h.Width('30'),
                h.Height('30'),
              ]),
              'Milestone',
            ],
          ),
        ],
      ),
      h.div(
        [h.Class('masthead-controls')],
        [mastheadActions(model, h), walletPanel(model, h)],
      ),
    ],
  )

/** Renders the shortcuts overlay. */
export const shellOverlayNodes = (
  model: Model,
  h: HtmlBuilder<MessageType>,
): ReadonlyArray<Html> => [shortcutsModalView(model, h)]

/** Renders signing, pending, receipt, rejection, and failure feedback. */
export const transactionFeedbackView = (
  model: Model,
  h: HtmlBuilder<MessageType>,
): Html =>
  TransactionState.match(model.transaction, {
    Idle: () => h.empty,
    Signing: ({ intent }) =>
      h.div(
        [h.Class('transaction-feedback transaction-signing'), h.Role('status')],
        [
          transactionTrack(['active', 'pending', 'pending'], h),
          h.div(
            [h.Class('tx-feedback-body')],
            [
              h.strong([], ['Signing']),
              h.p(
                [],
                [`${transactionIntentCopy(intent)}. Confirm in MetaMask.`],
              ),
              actionButton(
                'Cancel wait',
                Message.ClickedCancelTransactionWait(),
                false,
                h,
                'button-quiet',
              ),
            ],
          ),
        ],
      ),
    Pending: ({ intent, hash }) =>
      h.div(
        [h.Class('transaction-feedback transaction-pending'), h.Role('status')],
        [
          transactionTrack(['done', 'active', 'pending'], h),
          h.div(
            [h.Class('tx-feedback-body')],
            [
              h.strong([], ['Pending']),
              h.p(
                [],
                [`${transactionIntentCopy(intent)}. Waiting for a receipt.`],
              ),
              copyableCode(
                `tx-pending-${hash}`,
                hash,
                shortHash(hash),
                'transaction hash',
                model,
                h,
              ),
              actionButton(
                'Cancel wait',
                Message.ClickedCancelTransactionWait(),
                false,
                h,
                'button-quiet',
              ),
            ],
          ),
        ],
      ),
    ReceiptUnknown: ({ intent, hash, error }) =>
      h.div(
        [
          h.Class('transaction-feedback transaction-receipt-unknown'),
          h.Role('alert'),
        ],
        [
          transactionTrack(['done', 'warn', 'pending'], h),
          h.div(
            [h.Class('tx-feedback-body')],
            [
              h.strong([], ['Receipt unknown']),
              h.p(
                [],
                [
                  `${transactionIntentCopy(intent)} was broadcast, but its receipt is not confirmed. ${error.message}`,
                ],
              ),
              copyableCode(
                `tx-unknown-${hash}`,
                hash,
                hash,
                'transaction hash',
                model,
                h,
              ),
              h.p(
                [],
                [
                  'The transaction may still be included. Retry the receipt check. Do not send this action again.',
                ],
              ),
              actionButton(
                'Retry receipt',
                Message.ClickedRetryReceipt(),
                false,
                h,
                'button-outline',
              ),
              actionButton(
                'Unlock form',
                Message.ClickedCancelTransactionWait(),
                false,
                h,
                'button-quiet',
              ),
            ],
          ),
        ],
      ),
    Confirmed: ({ intent, hash, blockNumber }) =>
      h.div(
        [
          h.Class('transaction-feedback transaction-confirmed'),
          h.Role('status'),
        ],
        [
          transactionTrack(['done', 'done', 'done'], h),
          h.div(
            [h.Class('tx-feedback-body')],
            [
              h.strong([], ['Confirmed']),
              h.p(
                [],
                [`${transactionIntentCopy(intent)} in block ${blockNumber}.`],
              ),
              copyableCode(
                `tx-confirmed-${hash}`,
                hash,
                shortHash(hash),
                'transaction hash',
                model,
                h,
              ),
              actionButton(
                'Dismiss',
                Message.DismissedTransactionFeedback(),
                false,
                h,
                'button-quiet',
              ),
            ],
          ),
        ],
      ),
    Reverted: ({ intent, hash, blockNumber }) =>
      h.div(
        [h.Class('transaction-feedback transaction-reverted'), h.Role('alert')],
        [
          transactionTrack(['done', 'done', 'failed'], h),
          h.div(
            [h.Class('tx-feedback-body')],
            [
              h.strong([], ['Reverted']),
              h.p(
                [],
                [
                  `${transactionIntentCopy(intent)} reverted in block ${blockNumber}. No state change from this transaction remains.`,
                ],
              ),
              copyableCode(
                `tx-reverted-${hash}`,
                hash,
                shortHash(hash),
                'transaction hash',
                model,
                h,
              ),
              actionButton(
                'Dismiss',
                Message.DismissedTransactionFeedback(),
                false,
                h,
                'button-quiet',
              ),
            ],
          ),
        ],
      ),
    WalletRejected: ({ intent, error }) =>
      h.div(
        [h.Class('transaction-feedback transaction-rejected'), h.Role('alert')],
        [
          transactionTrack(['failed', 'pending', 'pending'], h),
          h.div(
            [h.Class('tx-feedback-body')],
            [
              h.strong([], ['Wallet rejected']),
              h.p([], [`${transactionIntentCopy(intent)}. ${error.message}`]),
              actionButton(
                'Dismiss',
                Message.DismissedTransactionFeedback(),
                false,
                h,
                'button-quiet',
              ),
            ],
          ),
        ],
      ),
    Failed: ({ intent, error }) =>
      h.div(
        [h.Class('transaction-feedback transaction-failed'), h.Role('alert')],
        [
          transactionTrack(['failed', 'pending', 'pending'], h),
          h.div(
            [h.Class('tx-feedback-body')],
            [
              h.strong([], ['Failed']),
              h.p([], [`${transactionIntentCopy(intent)}. ${error.message}`]),
              actionButton(
                'Dismiss',
                Message.DismissedTransactionFeedback(),
                false,
                h,
                'button-quiet',
              ),
            ],
          ),
        ],
      ),
  })
