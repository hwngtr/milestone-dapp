import { Effect, Layer } from 'effect'
import { Runtime } from 'foldkit'

import { loadConfig } from './config'
import { audioServiceLayer } from './craft/audio'
import { Message, Model, init, update, view } from './main'
import { subscriptions } from './subscriptions'

const root = document.getElementById('root')

Effect.runPromise(loadConfig)
  .then(async config => {
    const { chainServiceLayer } = await import('./adapters/viem')
    const resources = Layer.mergeAll(
      chainServiceLayer(config),
      audioServiceLayer,
    )

    const application = Runtime.makeApplication({
      Model,
      init: () => init(config),
      update,
      view,
      subscriptions,
      container: root,
      resources,
      devTools: { Message },
    })

    Runtime.run(application)
  })
  .catch(() => {
    if (root !== null) {
      root.textContent =
        'Milestone could not read its network configuration. Copy apps/web/.env.example to apps/web/.env, set every VITE value, and restart the dev server.'
    }
  })
