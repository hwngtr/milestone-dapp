# Weeks 5-6 Frontend Architecture

## Goal

Build a browser application that lists campaigns, opens one campaign, connects MetaMask, and submits every campaign action. The application must show signing, pending, confirmed, reverted, and wallet-rejected states. It must run against Anvil and an Alchemy RPC endpoint.

## Considered shapes

### Shape A. Feature Submodels from the start

Use a root shell with separate Submodels for the campaign list, campaign detail, create form, wallet, and transactions.

Advantages:
- Each feature has a small Model and Message union.
- The transaction Submodel can serve every action.
- Tests stay close to each feature.

Disadvantages:
- Parent lifting and OutMessage translation add code before the domain is stable.
- A course project with one page pays the composition cost early.
- Shared campaign data needs a parent owner anyway.

### Shape B. One root Model with focused modules

Use one root Model and Message union. Keep Schemas, chain operations, commands, update, and view helpers in separate files. The root Model owns wallet, campaign list, selected campaign, forms, and transaction state.

Advantages:
- One state owner matches Foldkit's core architecture.
- Story tests can drive the complete action flow.
- The chain adapter stays behind one Effect service.
- The project remains small enough to review.

Disadvantages:
- `main.ts` can grow as features are added.
- A later rewrite may be needed if the app gains independent pages.

## Decision

Use Shape B. Extract a Submodel only when a second page or an independent lifecycle appears. This follows the Laziness Protocol. The chain adapter follows Boundary Discipline. The transaction union follows Model the Domain.

## State ownership

The root Model is the only mutable application state.

| State | Owner | Shape |
|---|---|---|
| Wallet | Root Model | `Disconnected`, `Connecting`, `Connected`, `WrongNetwork`, `Failed` |
| Campaign list | Root Model | `Idle`, `Loading`, `Ready`, `Failed` |
| Selected campaign | Root Model | `Option<CampaignAddress>` plus a load state |
| Create form | Root Model | String fields plus `Option<FormError>` |
| Contribution input | Root Model | String field |
| Evidence input | Root Model | String field |
| Transaction | Root Model | `Idle`, `Signing`, `Pending`, `Confirmed`, `Reverted`, `Failed` |

Commands and Subscriptions never mutate the Model. They return Messages. Only `update` changes state.

## Domain data

The chain adapter parses RPC values once. The rest of the application receives domain values.

- `CampaignSummary`: address, title, creator, goal, deadline, creation deposit, deployment block.
- `CampaignDetail`: summary fields plus stored status, total raised, challenge window, locked deposit, donor contribution, milestones, and creator withdrawable amount.
- `Milestone`: id, amount, status, delivered time, window end, objection weight, quorum, evidence hash, and donor-objected flag.
- `TransactionIntent`: create, contribute, deliver, object, release, finalize, claim refund, or withdraw.
- `ActionError`: stable code, safe message, and retryable flag.

The UI derives the effective campaign status from stored status, deadline, goal, and total raised. This matches the contract's lazy deadline transition without writing to the chain during a read.

## Transaction flow

1. The user submits an action.
2. `update` stores `Signing` and returns `SubmitTransaction`.
3. The chain service calls the wallet.
4. A returned hash produces `Pending` and starts `WaitForReceipt`.
5. A successful receipt produces `Confirmed`.
6. A reverted receipt produces `Reverted`.
7. A wallet rejection or RPC failure produces `Failed`.

Only one transaction is active at a time. The UI disables other write actions while the transaction is `Signing` or `Pending`.

## Module boundaries

```text
apps/web/src/
  main.ts             Model, Message, init, update, view composition
  model.ts            Schemas and domain types
  message.ts          Message union
  domain.ts           Pure status, validation, and formatting rules
  commands.ts         Foldkit Commands
  subscriptions.ts    Wallet events and campaign refresh timer
  chain.ts            Effect service port
  config.ts           Boundary parsing for Vite environment values
  abi.ts              Campaign and factory ABI
  adapters/viem.ts    Alchemy/Anvil reads, MetaMask writes, receipt polling
  view/               Pure HTML view helpers and styles
  entry.ts            Runtime bootstrap
```

The Alchemy URL, factory address, chain ID, and deployment block enter through `config.ts`. No other module reads `import.meta.env`.

## Provider boundary

`ChainService` is the only application port. `ViemChainService` is the only adapter that imports viem. The public client uses the configured RPC URL. The wallet client uses the injected EIP-1193 provider. Local development defaults to Anvil. Sepolia uses an Alchemy URL supplied through environment configuration.

The frontend does not hide an Alchemy key. A browser-visible key must have domain restrictions and a spending limit. The README must state this.

## Contract read API

Add these views without changing storage layout or authority:

- `milestoneView(uint8)` returns amount, delivered time, window end, objection weight, quorum, and status.
- `hasObjected(uint8, address)` returns the donor's objection flag.
- `creatorWithdrawableAmount()` returns creator credit minus withdrawn credit.

Add the existing `challengeWindow()` and `lockedDeposit()` getters to `ICampaign`.

## Verification

- Foundry tests cover every new view and all existing invariants.
- Story tests cover transaction transitions and validation.
- Scene tests cover wallet connection, campaign selection, contribution, and transaction feedback.
- A viem integration script runs create, contribute, finalize, deliver, object, release, refund, and withdraw against Anvil.
- A local browser pass loads the built UI against a real Anvil deployment.
- `forge test`, web typecheck, lint, unit tests, and production build must pass.

## Non-goals for Weeks 5-6

- D1 projection and Alchemy webhooks.
- R2 evidence upload.
- zkSync deployment.
- Production key secrecy.
-ERC-20 contributions.
- A production indexer.
