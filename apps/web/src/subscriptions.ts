import { Effect, Array as EffectArray, Option, Schema, Stream } from 'effect'
import { Subscription } from 'foldkit'

import { ChainService } from './chain'
import { AudioService } from './craft/audio'
import { audioGestureStream, hotkeyStream } from './craft/tactile'
import { milestoneTally, proofStepOrder } from './domain'
import { Message } from './message'
import { Address, type CreateForm, type Model, ProofStepId } from './model'

const TransactionAudioTag = Schema.Literals([
  'Idle',
  'Signing',
  'Pending',
  'ReceiptUnknown',
  'Confirmed',
  'Reverted',
  'WalletRejected',
  'Failed',
])

const isCreateTallyBalanced = (form: CreateForm): boolean => {
  const tally = milestoneTally(form)
  return (
    Option.isSome(tally.maybeGoal) &&
    tally.invalidEntries === 0 &&
    EffectArray.isReadonlyArrayNonEmpty(tally.amounts) &&
    tally.total === tally.maybeGoal.value
  )
}

/** Wallet provider events, focused campaign refresh timer, hotkeys, and procedural audio cues. */
export const subscriptions = Subscription.make<
  Model,
  Message,
  ChainService | AudioService
>()(entry => ({
  wallet: entry(
    {},
    {
      modelToDependencies: () => ({}),
      dependenciesToStream: () =>
        Stream.unwrap(
          Effect.map(ChainService, chain =>
            chain.walletEvents.pipe(Stream.map(() => Message.WalletChanged())),
          ),
        ),
    },
  ),
  refresh: entry(
    {
      maybeSelectedAddress: Schema.Option(Address),
    },
    {
      modelToDependencies: model => ({
        maybeSelectedAddress: model.maybeSelectedAddress,
      }),
      dependenciesToStream: ({ maybeSelectedAddress }) =>
        Option.isSome(maybeSelectedAddress)
          ? Stream.tick('4 seconds').pipe(
              Stream.as(Message.ClickedRefreshCampaigns()),
            )
          : Stream.empty,
    },
  ),
  displayClock: entry(
    {
      maybeSelectedAddress: Schema.Option(Address),
    },
    {
      modelToDependencies: model => ({
        maybeSelectedAddress: model.maybeSelectedAddress,
      }),
      dependenciesToStream: ({ maybeSelectedAddress }) =>
        Option.isSome(maybeSelectedAddress)
          ? Stream.tick('1 second').pipe(
              Stream.as(Message.TickedDisplayClock()),
            )
          : Stream.empty,
    },
  ),
  hotkeys: entry(
    {},
    {
      modelToDependencies: () => ({}),
      dependenciesToStream: () => hotkeyStream,
    },
  ),
  audioGestures: entry(
    {},
    {
      modelToDependencies: () => ({}),
      dependenciesToStream: () =>
        Stream.unwrap(
          Effect.map(AudioService, audio =>
            audioGestureStream.pipe(
              Stream.tap(kind =>
                kind === 'unlock'
                  ? audio.unlockFromGesture
                  : audio.play('click'),
              ),
              Stream.drain,
            ),
          ),
        ),
    },
  ),
  audioToggle: entry(
    { audioEnabled: Schema.Boolean },
    {
      modelToDependencies: model => ({ audioEnabled: model.audioEnabled }),
      dependenciesToStream: ({ audioEnabled }) =>
        Stream.unwrap(
          Effect.map(AudioService, audio =>
            Stream.fromEffect(
              audio
                .setEnabled(audioEnabled)
                .pipe(
                  Effect.flatMap(() =>
                    audio.play(audioEnabled ? 'unmute' : 'mute'),
                  ),
                ),
            ).pipe(Stream.drain),
          ),
        ),
    },
  ),
  txAudio: entry(
    { txTag: TransactionAudioTag },
    {
      modelToDependencies: model => ({ txTag: model.transaction._tag }),
      dependenciesToStream: ({ txTag }) => {
        if (txTag === 'Signing') {
          return Stream.unwrap(
            Effect.map(AudioService, audio =>
              Stream.fromEffect(audio.play('signing')).pipe(Stream.drain),
            ),
          )
        }
        if (txTag === 'Confirmed') {
          return Stream.unwrap(
            Effect.map(AudioService, audio =>
              Stream.fromEffect(audio.play('confirmed')).pipe(Stream.drain),
            ),
          )
        }
        if (
          txTag === 'Reverted' ||
          txTag === 'Failed' ||
          txTag === 'WalletRejected'
        ) {
          return Stream.unwrap(
            Effect.map(AudioService, audio =>
              Stream.fromEffect(audio.play('error')).pipe(Stream.drain),
            ),
          )
        }
        return Stream.empty
      },
    },
  ),
  proofAudio: entry(
    { proofDrawerOpen: Schema.Boolean, proofStep: ProofStepId },
    {
      modelToDependencies: model => ({
        proofDrawerOpen: model.proofDrawerOpen,
        proofStep: model.proofStep,
      }),
      dependenciesToStream: ({ proofDrawerOpen, proofStep }) => {
        if (!proofDrawerOpen) {
          return Stream.empty
        }
        const stepIndex = Math.max(0, proofStepOrder.indexOf(proofStep))
        return Stream.unwrap(
          Effect.map(AudioService, audio =>
            Stream.fromEffect(audio.play('step', stepIndex)).pipe(Stream.drain),
          ),
        )
      },
    },
  ),
  tallyAudio: entry(
    { isBalanced: Schema.Boolean },
    {
      modelToDependencies: model => ({
        isBalanced: isCreateTallyBalanced(model.createForm),
      }),
      dependenciesToStream: ({ isBalanced }) =>
        isBalanced
          ? Stream.unwrap(
              Effect.map(AudioService, audio =>
                Stream.fromEffect(audio.play('tallyBalanced')).pipe(
                  Stream.drain,
                ),
              ),
            )
          : Stream.empty,
    },
  ),
}))
