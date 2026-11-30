# Milestone Web

Foldkit, Effect, and viem client for the Milestone escrow-crowdfunding contracts.

## Interface

The web client uses a readability-first layout. Campaigns and milestones are open rows. Forms and transaction feedback use solid surfaces and clear borders. Riso color appears only in small brand accents. Motion confirms the hero underline, button presses, row hover, and transaction feedback. Reduced-motion preferences remove transform movement. The interface uses the warm paper, orange, and moss colorway with a clean geometric logo.

## Local development

Start Anvil in a dedicated terminal:

```bash
make anvil
```

In a second terminal, run:

```bash
make web-install
cp apps/web/.env.example apps/web/.env
make deploy-local
make web-dev
```

Set `VITE_FACTORY_ADDRESS` to the address printed by `make deploy-local`. Set `VITE_DEPLOYMENT_BLOCK` to the block that contains that deployment. A fresh local factory uses block 1.
The defaults target Anvil at `http://127.0.0.1:8545` on chain `31337`. If the client cannot reach the
network, confirm that the `make anvil` terminal is still running.

## Configuration

| Variable                | Purpose                                        |
| ----------------------- | ---------------------------------------------- |
| `VITE_RPC_URL`          | Anvil or Alchemy JSON-RPC endpoint             |
| `VITE_CHAIN_ID`         | Expected wallet chain ID                       |
| `VITE_FACTORY_ADDRESS`  | Deployed `CampaignFactory` address             |
| `VITE_DEPLOYMENT_BLOCK` | First block that can contain `CampaignCreated` |
| `VITE_NETWORK_NAME`     | Network label shown in the client              |

Only `src/config.ts` reads `import.meta.env`. The parsed configuration stays outside the Model.
The RPC URL can contain an Alchemy key, so the key is visible in the browser. Restrict it to the
app domain and set a spending limit.

## Architecture

`src/main.ts` owns the root Model, Message handling, initialization, and view composition.
`src/domain.ts` contains pure validation and status rules. `src/commands.ts` and
`src/subscriptions.ts` return Messages without mutating state. `ChainService` is the only
application port. `src/adapters/viem.ts` implements it with viem and the injected EIP-1193 wallet.

All runtime boot code stays in `src/entry.ts`. Tests import the pure definitions without starting a
browser runtime.

## Verification

```bash
make web-typecheck
make web-lint
make web-test
make web-build
make web-e2e
make web-e2e-preview
```

The current web suite has 151 tests across 9 files. Story tests drive the reducer. Scene tests drive the rendered controls.

`make web-e2e` starts isolated Anvil and Vite processes. It creates live campaigns through the browser and runs the full lifecycle and wallet-failure tests. `make web-e2e-preview` builds the production client and runs its smoke test. Both commands stop their services when they finish.

The project defers D1, R2, webhooks, and a Cloudflare Worker. The client reads the configured RPC directly. See `docs/07-demo-guide.md` for the manual MetaMask demo.
