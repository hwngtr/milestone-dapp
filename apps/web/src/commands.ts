import { Effect, Schema } from 'effect'
import { Command } from 'foldkit'

import { ChainService } from './chain'
import { Message } from './message'
import {
  Address,
  type CopyError,
  MotionPreference,
  SurfaceTheme,
  TransactionHash,
  TransactionIntent,
} from './model'

/** Reads the current wallet snapshot without requesting access. */
export const ReadWallet = Command.define('ReadWallet', {
  args: { requestId: Schema.Number },
  messages: [Message.CompletedReadWallet, Message.FailedReadWallet],
  execute: ({ requestId }) =>
    ChainService.pipe(
      Effect.flatMap(chain => chain.readWallet),
      Effect.map(maybeSnapshot =>
        Message.CompletedReadWallet({ requestId, maybeSnapshot }),
      ),
      Effect.catch(error =>
        Effect.succeed(Message.FailedReadWallet({ requestId, error })),
      ),
    ),
})

/** Requests MetaMask account access. */
export const ConnectWallet = Command.define('ConnectWallet', {
  args: { requestId: Schema.Number },
  messages: [Message.CompletedConnectWallet, Message.FailedConnectWallet],
  execute: ({ requestId }) =>
    ChainService.pipe(
      Effect.flatMap(chain => chain.connectWallet),
      Effect.map(snapshot =>
        Message.CompletedConnectWallet({ requestId, snapshot }),
      ),
      Effect.catch(error =>
        Effect.succeed(Message.FailedConnectWallet({ requestId, error })),
      ),
    ),
})

/** Switches MetaMask to the configured chain and adds it when required. */
export const SwitchNetwork = Command.define('SwitchNetwork', {
  args: { requestId: Schema.Number },
  messages: [Message.CompletedSwitchNetwork, Message.FailedSwitchNetwork],
  execute: ({ requestId }) =>
    ChainService.pipe(
      Effect.flatMap(chain => chain.switchNetwork),
      Effect.map(snapshot =>
        Message.CompletedSwitchNetwork({ requestId, snapshot }),
      ),
      Effect.catch(error =>
        Effect.succeed(Message.FailedSwitchNetwork({ requestId, error })),
      ),
    ),
})

/** Loads factory deposit and the latest chain timestamp. */
export const LoadFactoryInfo = Command.define('LoadFactoryInfo', {
  args: { requestId: Schema.Number },
  messages: [Message.CompletedLoadFactoryInfo, Message.FailedLoadFactoryInfo],
  execute: ({ requestId }) =>
    ChainService.pipe(
      Effect.flatMap(chain => chain.getFactoryInfo),
      Effect.map(info => Message.CompletedLoadFactoryInfo({ requestId, info })),
      Effect.catch(error =>
        Effect.succeed(Message.FailedLoadFactoryInfo({ requestId, error })),
      ),
    ),
})

/** Loads campaign summaries from CampaignCreated logs. */
export const LoadCampaigns = Command.define('LoadCampaigns', {
  args: { requestId: Schema.Number },
  messages: [Message.CompletedLoadCampaigns, Message.FailedLoadCampaigns],
  execute: ({ requestId }) =>
    ChainService.pipe(
      Effect.flatMap(chain => chain.listCampaigns),
      Effect.map(campaigns =>
        Message.CompletedLoadCampaigns({ requestId, campaigns }),
      ),
      Effect.catch(error =>
        Effect.succeed(Message.FailedLoadCampaigns({ requestId, error })),
      ),
    ),
})

/** Loads one campaign at the latest chain block for the current account. */
export const LoadCampaignDetail = Command.define('LoadCampaignDetail', {
  args: {
    campaign: Address,
    requestId: Schema.Number,
    maybeAccount: Schema.Option(Address),
  },
  messages: [
    Message.CompletedLoadCampaignDetail,
    Message.FailedLoadCampaignDetail,
  ],
  execute: ({ campaign, requestId, maybeAccount }) =>
    ChainService.pipe(
      Effect.flatMap(chain => chain.getCampaignDetail(campaign, maybeAccount)),
      Effect.map(detail =>
        Message.CompletedLoadCampaignDetail({
          address: campaign,
          requestId,
          detail,
        }),
      ),
      Effect.catch(error =>
        Effect.succeed(
          Message.FailedLoadCampaignDetail({
            address: campaign,
            requestId,
            error,
          }),
        ),
      ),
    ),
})

/** Submits one validated transaction intent to the wallet. */
export const SubmitTransaction = Command.define('SubmitTransaction', {
  args: {
    requestId: Schema.Number,
    intent: TransactionIntent,
    expectedAccount: Address,
  },
  messages: [
    Message.CompletedSubmitTransaction,
    Message.FailedSubmitTransaction,
  ],
  execute: ({ requestId, intent, expectedAccount }) =>
    ChainService.pipe(
      Effect.flatMap(chain => chain.submitTransaction(intent, expectedAccount)),
      Effect.map(hash =>
        Message.CompletedSubmitTransaction({ requestId, intent, hash }),
      ),
      Effect.catch(error =>
        Effect.succeed(
          Message.FailedSubmitTransaction({ requestId, intent, error }),
        ),
      ),
    ),
})

/** Polls viem until a transaction receipt is confirmed or reverted. */
export const WaitForReceipt = Command.define('WaitForReceipt', {
  args: {
    requestId: Schema.Number,
    intent: TransactionIntent,
    hash: TransactionHash,
  },
  messages: [Message.CompletedWaitForReceipt, Message.FailedWaitForReceipt],
  execute: ({ requestId, intent, hash }) =>
    ChainService.pipe(
      Effect.flatMap(chain => chain.waitForReceipt(hash)),
      Effect.map(receipt =>
        Message.CompletedWaitForReceipt({ requestId, intent, receipt }),
      ),
      Effect.catch(error =>
        Effect.succeed(
          Message.FailedWaitForReceipt({ requestId, intent, hash, error }),
        ),
      ),
    ),
})

const tryPersistTheme = (theme: SurfaceTheme): boolean => {
  if (typeof localStorage === 'undefined') {
    return false
  }
  try {
    localStorage.setItem('milestone-theme', theme)
    return true
  } catch {
    return false
  }
}

/** Applies the active surface theme and attempts to persist it in the browser. */
export const PersistTheme = Command.define('PersistTheme', {
  args: { theme: SurfaceTheme },
  messages: [Message.CompletedPersistTheme],
  execute: ({ theme }) =>
    Effect.sync(() => {
      if (typeof document !== 'undefined') {
        const root = document.documentElement
        const motionPref = root.dataset.motion
        const reduceMotion =
          motionPref === 'reduced' ||
          (motionPref !== 'full' &&
            typeof window !== 'undefined' &&
            typeof window.matchMedia === 'function' &&
            window.matchMedia('(prefers-reduced-motion: reduce)').matches)
        if (!reduceMotion && typeof window !== 'undefined') {
          root.classList.add('theme-transition')
          window.setTimeout(() => {
            root.classList.remove('theme-transition')
          }, 260)
        }
        root.dataset.theme = theme
      }
      tryPersistTheme(theme)
      return Message.CompletedPersistTheme()
    }),
})

const tryPersistMotion = (motion: MotionPreference): boolean => {
  if (typeof localStorage === 'undefined') {
    return false
  }
  try {
    localStorage.setItem('milestone-motion', motion)
    return true
  } catch {
    return false
  }
}

/** Applies the active motion preference and attempts to persist it in the browser. */
export const PersistMotion = Command.define('PersistMotion', {
  args: { motion: MotionPreference },
  messages: [Message.CompletedPersistMotion],
  execute: ({ motion }) =>
    Effect.sync(() => {
      if (typeof document !== 'undefined') {
        document.documentElement.dataset.motion = motion
      }
      tryPersistMotion(motion)
      return Message.CompletedPersistMotion()
    }),
})

const clipboardUnavailable = (): CopyError => ({
  operation: 'copy value to clipboard',
  code: 'CLIPBOARD_UNAVAILABLE',
  message:
    'Clipboard access is not available. Select the value and copy it manually.',
  retryable: false,
})

const clipboardWriteFailed = (): CopyError => ({
  operation: 'copy value to clipboard',
  code: 'CLIPBOARD_WRITE_FAILED',
  message:
    'The browser did not copy the value. Select the value and copy it manually.',
  retryable: true,
})

/** Copies one full display value to the clipboard. */
export const CopyText = Command.define('CopyText', {
  args: {
    targetId: Schema.String,
    value: Schema.String,
    label: Schema.String,
  },
  messages: [Message.CompletedCopyValue, Message.FailedCopyValue],
  execute: ({ targetId, value, label }) =>
    Effect.gen(function* () {
      if (
        typeof navigator === 'undefined' ||
        typeof navigator.clipboard?.writeText !== 'function'
      ) {
        return yield* Effect.fail(clipboardUnavailable())
      }
      yield* Effect.tryPromise({
        try: () => navigator.clipboard.writeText(value),
        catch: clipboardWriteFailed,
      })
      return Message.CompletedCopyValue({ targetId, label })
    }).pipe(
      Effect.catch(error =>
        Effect.succeed(Message.FailedCopyValue({ targetId, label, error })),
      ),
    ),
})

/** Clears transient copy confirmation after a short visual hold. */
export const ClearCopyAfterDelay = Command.define('ClearCopyAfterDelay', {
  args: { targetId: Schema.String },
  messages: [Message.ClearedCopyFeedback],
  execute: ({ targetId }) =>
    Effect.sleep('1600 millis').pipe(
      Effect.as(Message.ClearedCopyFeedback({ targetId })),
    ),
})

/** Computes a keccak256 evidence hash through the ChainService boundary. */
export const HashEvidenceNote = Command.define('HashEvidenceNote', {
  args: { milestoneId: Schema.Number, note: Schema.String },
  messages: [Message.CompletedHashEvidenceNote],
  execute: ({ milestoneId, note }) =>
    ChainService.pipe(
      Effect.flatMap(chain => chain.hashEvidenceText(note)),
      Effect.map(hash =>
        Message.CompletedHashEvidenceNote({ milestoneId, hash }),
      ),
    ),
})
