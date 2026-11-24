# Agent Development Notes

Read [`FOLDKIT.md`](./FOLDKIT.md) before writing code in this app.

subtree_prompted: true

## Project Notes

- This app is the browser client for the Milestone escrow-crowdfunding contracts.
- The root Model owns wallet, campaign list, selected campaign, forms, and transaction state.
- Only `src/adapters/viem.ts` imports viem. Domain modules receive parsed values.
- Only `src/config.ts` reads `import.meta.env`.
- Use `Option` for absence. Model bigint values use `Schema.BigIntFromString`.
- Campaign detail uses the latest block timestamp from the chain. Do not use `Date.now()` for deadline status.
- Local defaults target Anvil at `http://127.0.0.1:8545` on chain `31337`.
- A browser-visible Alchemy key must have domain restrictions and a spending limit.
- Run `pnpm typecheck`, `pnpm lint`, `pnpm test`, and `pnpm build` before a commit.
