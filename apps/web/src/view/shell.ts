import type { Html, HtmlBuilder } from 'foldkit/html'

import { isWriteLocked, shortAddress } from '../domain'
import { Message, type Message as MessageType } from '../message'
import { type Model, TransactionState, WalletState } from '../model'
import { actionButton, shortHash, transactionIntentCopy } from './shared'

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
              h.code([], [shortAddress(account)]),
            ],
          ),
        WrongNetwork: ({ account, chainId }) =>
          h.div(
            [h.Class('wallet-identity wallet-wrong')],
            [
              h.span([], [`Wrong network ${chainId}`]),
              h.code([], [shortAddress(account)]),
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

/** Renders the masthead, network identity, and wallet controls. */
export const mastheadView = (model: Model, h: HtmlBuilder<MessageType>): Html =>
  h.header(
    [h.Class('masthead')],
    [
      h.div(
        [h.Class('brand-lockup')],
        [
          h.p([h.Class('eyebrow')], ['On-chain escrow / public ledger']),
          h.p(
            [h.Class('wordmark')],
            [
              h.img([
                h.Class('brand-mark'),
                h.Src('/riso/milestone-mark.svg'),
                h.Alt(''),
                h.Width('30'),
                h.Height('30'),
              ]),
              'MILESTONE',
            ],
          ),
        ],
      ),
      walletPanel(model, h),
    ],
  )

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
          h.strong([], ['Signing']),
          h.p([], [`${transactionIntentCopy(intent)}. Confirm in MetaMask.`]),
        ],
      ),
    Pending: ({ intent, hash }) =>
      h.div(
        [h.Class('transaction-feedback transaction-pending'), h.Role('status')],
        [
          h.strong([], ['Pending']),
          h.p([], [`${transactionIntentCopy(intent)}. Waiting for a receipt.`]),
          h.code([], [shortHash(hash)]),
        ],
      ),
    ReceiptUnknown: ({ intent, hash, error }) =>
      h.div(
        [
          h.Class('transaction-feedback transaction-receipt-unknown'),
          h.Role('alert'),
        ],
        [
          h.strong([], ['Receipt unknown']),
          h.p(
            [],
            [
              `${transactionIntentCopy(intent)} was broadcast, but its receipt is not confirmed. ${error.message}`,
            ],
          ),
          h.code([], [hash]),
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
        ],
      ),
    Confirmed: ({ intent, hash, blockNumber }) =>
      h.div(
        [
          h.Class('transaction-feedback transaction-confirmed'),
          h.Role('status'),
        ],
        [
          h.strong([], ['Confirmed']),
          h.p(
            [],
            [`${transactionIntentCopy(intent)} in block ${blockNumber}.`],
          ),
          h.code([], [shortHash(hash)]),
          actionButton(
            'Dismiss',
            Message.DismissedTransactionFeedback(),
            false,
            h,
            'button-quiet',
          ),
        ],
      ),
    Reverted: ({ intent, hash, blockNumber }) =>
      h.div(
        [h.Class('transaction-feedback transaction-reverted'), h.Role('alert')],
        [
          h.strong([], ['Reverted']),
          h.p(
            [],
            [
              `${transactionIntentCopy(intent)} reverted in block ${blockNumber}. No state change from this transaction remains.`,
            ],
          ),
          h.code([], [shortHash(hash)]),
          actionButton(
            'Dismiss',
            Message.DismissedTransactionFeedback(),
            false,
            h,
            'button-quiet',
          ),
        ],
      ),
    WalletRejected: ({ intent, error }) =>
      h.div(
        [h.Class('transaction-feedback transaction-rejected'), h.Role('alert')],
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
    Failed: ({ intent, error }) =>
      h.div(
        [h.Class('transaction-feedback transaction-failed'), h.Role('alert')],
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
  })
