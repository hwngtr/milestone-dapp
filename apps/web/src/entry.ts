import { Effect } from 'effect'
import { Runtime } from 'foldkit'

import { chainServiceLayer } from './adapters/viem'
import { loadConfig } from './config'
import { Message, Model, init, update, view } from './main'
import { subscriptions } from './subscriptions'

const root = document.getElementById('root')

Effect.runPromise(loadConfig)
  .then(config => {
    const application = Runtime.makeApplication({
      Model,
      init: () => init(config),
      update,
      view,
      subscriptions,
      container: root,
      resources: chainServiceLayer(config),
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
