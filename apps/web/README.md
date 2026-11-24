# Milestone Web

Foldkit, Effect, and viem client for the Milestone escrow-crowdfunding contracts.

## Interface

The web client uses a Riso-inspired print layer with deterministic SVG paper and halftone tiles, registration marks, hard shadows, and CSS-only feedback. Reduced-motion preferences keep gentle opacity changes and remove movement.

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

Set `VITE_FACTORY_ADDRESS` and `VITE_DEPLOYMENT_BLOCK` to the values printed by `make deploy-local`.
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
```

Story tests drive the reducer. Scene tests drive the rendered controls. The current web suite has 56
tests: 21 Story, 20 Scene, 5 configuration, 6 error-mapping, and 4 receipt-boundary tests. The project defers D1, R2,
webhooks, and a Cloudflare Worker. The client reads the configured RPC directly.
