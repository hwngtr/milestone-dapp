import { Effect, Option, Schema, Stream } from 'effect'
import { Subscription } from 'foldkit'

import { ChainService } from './chain'
import { Message } from './message'
import { Address, type Model } from './model'

/** Wallet provider events and the focused campaign refresh timer. */
export const subscriptions = Subscription.make<Model, Message, ChainService>()(
  entry => ({
    wallet: entry(
      {},
      {
        modelToDependencies: () => ({}),
        dependenciesToStream: () =>
          Stream.unwrap(
            Effect.map(ChainService, chain =>
              chain.walletEvents.pipe(
                Stream.map(() => Message.WalletChanged()),
              ),
            ),
          ),
      },
    ),
    refresh: entry(
      { maybeSelectedAddress: Schema.Option(Address) },
      {
        modelToDependencies: model => ({
          maybeSelectedAddress: model.maybeSelectedAddress,
        }),
        dependenciesToStream: ({ maybeSelectedAddress }) =>
          Option.match(maybeSelectedAddress, {
            onNone: () => Stream.empty,
            onSome: () =>
              Stream.tick('4 seconds').pipe(
                Stream.as(Message.ClickedRefreshCampaigns()),
              ),
          }),
      },
    ),
  }),
)
