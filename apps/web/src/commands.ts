import { Effect, Schema } from 'effect'
import { Command } from 'foldkit'

import { ChainService } from './chain'
import { Message } from './message'
import { Address, TransactionHash, TransactionIntent } from './model'

/** Reads the current wallet snapshot without requesting access. */
export const ReadWallet = Command.define('ReadWallet', {
  messages: [Message.CompletedReadWallet, Message.FailedReadWallet],
  execute: ChainService.pipe(
    Effect.flatMap(chain => chain.readWallet),
    Effect.map(maybeSnapshot => Message.CompletedReadWallet({ maybeSnapshot })),
    Effect.catch(error => Effect.succeed(Message.FailedReadWallet({ error }))),
  ),
})

/** Requests MetaMask account access. */
export const ConnectWallet = Command.define('ConnectWallet', {
  messages: [Message.CompletedConnectWallet, Message.FailedConnectWallet],
  execute: ChainService.pipe(
    Effect.flatMap(chain => chain.connectWallet),
    Effect.map(snapshot => Message.CompletedConnectWallet({ snapshot })),
    Effect.catch(error =>
      Effect.succeed(Message.FailedConnectWallet({ error })),
    ),
  ),
})

/** Switches MetaMask to the configured chain and adds it when required. */
export const SwitchNetwork = Command.define('SwitchNetwork', {
  messages: [Message.CompletedSwitchNetwork, Message.FailedSwitchNetwork],
  execute: ChainService.pipe(
    Effect.flatMap(chain => chain.switchNetwork),
    Effect.map(snapshot => Message.CompletedSwitchNetwork({ snapshot })),
    Effect.catch(error =>
      Effect.succeed(Message.FailedSwitchNetwork({ error })),
    ),
  ),
})

/** Loads factory deposit and the latest chain timestamp. */
export const LoadFactoryInfo = Command.define('LoadFactoryInfo', {
  messages: [Message.CompletedLoadFactoryInfo, Message.FailedLoadFactoryInfo],
  execute: ChainService.pipe(
    Effect.flatMap(chain => chain.getFactoryInfo),
    Effect.map(info => Message.CompletedLoadFactoryInfo({ info })),
    Effect.catch(error =>
      Effect.succeed(Message.FailedLoadFactoryInfo({ error })),
    ),
  ),
})

/** Loads campaign summaries from CampaignCreated logs. */
export const LoadCampaigns = Command.define('LoadCampaigns', {
  messages: [Message.CompletedLoadCampaigns, Message.FailedLoadCampaigns],
  execute: ChainService.pipe(
    Effect.flatMap(chain => chain.listCampaigns),
    Effect.map(campaigns => Message.CompletedLoadCampaigns({ campaigns })),
    Effect.catch(error =>
      Effect.succeed(Message.FailedLoadCampaigns({ error })),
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
  args: { intent: TransactionIntent },
  messages: [
    Message.CompletedSubmitTransaction,
    Message.FailedSubmitTransaction,
  ],
  execute: ({ intent }) =>
    ChainService.pipe(
      Effect.flatMap(chain => chain.submitTransaction(intent)),
      Effect.map(hash => Message.CompletedSubmitTransaction({ intent, hash })),
      Effect.catch(error =>
        Effect.succeed(Message.FailedSubmitTransaction({ intent, error })),
      ),
    ),
})

/** Polls viem until a transaction receipt is confirmed or reverted. */
export const WaitForReceipt = Command.define('WaitForReceipt', {
  args: { intent: TransactionIntent, hash: TransactionHash },
  messages: [Message.CompletedWaitForReceipt, Message.FailedWaitForReceipt],
  execute: ({ intent, hash }) =>
    ChainService.pipe(
      Effect.flatMap(chain => chain.waitForReceipt(hash)),
      Effect.map(receipt =>
        Message.CompletedWaitForReceipt({ intent, receipt }),
      ),
      Effect.catch(error =>
        Effect.succeed(Message.FailedWaitForReceipt({ intent, hash, error })),
      ),
    ),
})
