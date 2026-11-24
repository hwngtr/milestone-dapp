# Milestone Web

Foldkit, Effect, and viem client for the Milestone escrow-crowdfunding contracts.

## Local development

```bash
cp .env.example .env
pnpm install
pnpm dev
```

Set `VITE_FACTORY_ADDRESS` to the factory printed by `make deploy-local`. Run Anvil and deploy the factory from the repository root before starting the app.

For Sepolia, set `VITE_RPC_URL` to an Alchemy endpoint, `VITE_CHAIN_ID=11155111`, and the deployed factory address and block. Restrict the browser-visible Alchemy key to the app domain and set a spending limit.
