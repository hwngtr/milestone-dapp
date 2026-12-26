# Milestone, escrow crowdfunding dApp

Current Topics in CS individual project at VGU. Weeks 1-2 delivered the proposal, the necessity
analysis, and the architecture. Weeks 3-4 delivered the contracts and hardening. Weeks 5-6
delivered the Foldkit web client.

**Live demo:** https://milestone.hwngtr.dev — Ethereum Sepolia, factory
`0x0dFA9D59895066aD03465ec473fE52787D0b6d59` deployed in block `12418765`, RPC
`https://ethereum-sepolia-rpc.publicnode.com`. Cloudflare Pages project `milestone-dapp`
(`deploy/cloudflare-cf-deploy.sh`).

**Claim:** Crowdfunding holds donor money in a contract and releases it one milestone at a time.
Donors can object and claim refunds. No privileged key can move the funds.

## Deliverables

| File | What it is |
|---|---|
| `docs/01-proposal.md` | Project proposal, scope, success criteria, risks, and schedule |
| `docs/02-blockchain-necessity-analysis.md` | Chain versus database argument with cost numbers |
| `docs/03-architecture.md` | Components, contract design, trust boundary, and implementation status |
| `docs/04-security-preview.md` | Threat model, mitigations, and invariants |
| `docs/05-frontend-architecture.md` | Foldkit, Effect, viem, transaction states, and provider boundary |
| `docs/06-weeks-5-6-verification.md` | Anvil browser lifecycle, transaction hashes, test results, and screenshots |
| `docs/07-demo-guide.md` | Five-minute contract demo, browser flow, refund demo, and failure checks |
| `docs/08-full-functional-audit.md` | Full test results, critical fixes, browser coverage, and remaining limits |
| `contracts/Campaign.sol` | Funding, milestones, challenge windows, veto, refunds, and pull payouts |
| `contracts/CampaignFactory.sol` | EIP-1167 clone factory with no authority over campaign funds |
| `apps/web/` | Foldkit, Effect, and viem browser client |
| `tests/` | 52 Foundry unit, invariant, reentrancy, and gas-scaling tests |
| `docs/gas-optimization-report.md` | Measured gas before and after the Week 3-4 optimization pass |
| `deploy/demo.sh` | Full contract lifecycle on a fresh Anvil node |
| `PLAN.md` | Week-by-week status |

Week 1-2 submission package: `Submission-v2.pdf`. Week 3-4 presentation:
`milestone-week3-4-code-demo.pptx`.

## Run the contracts

```bash
export PATH="$PATH:$HOME/.foundry/bin"
make test
make demo
make snapshot
make anvil
make deploy-local
```

`make demo` runs create, contribute, deliver, release, completion, and creator withdrawal. It
starts Anvil when needed and also works on an existing node.
`make deploy-local` prints the factory address for the web client.

## Run the web client

The one-command local demo is:

```bash
make dev
```

It starts persistent Anvil, deploys the factory when needed, and starts Vite with the deployed factory address.

The client uses Foldkit 0.171.0, Effect 4.1.5, and viem 2.58.6. One root Model owns wallet state, campaign reads, forms, and transaction feedback. `ChainService` is the only provider port. `src/adapters/viem.ts` is the only module that imports viem.

For separate terminals, start Anvil first:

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

Set `VITE_FACTORY_ADDRESS` and `VITE_DEPLOYMENT_BLOCK` to the values printed by the deployment.
The local defaults use Anvil at `http://127.0.0.1:8545` on chain `31337`. If the client reports that
it cannot reach the network, confirm that the `make anvil` terminal is still running.

For Sepolia, set `VITE_RPC_URL` to an Alchemy endpoint, `VITE_CHAIN_ID=11155111`, and the deployed
factory address and block. A browser-visible Alchemy key is not secret. Restrict it to the app
domain and set a spending limit.

Available web targets:

```bash
make web-test
make web-e2e
make web-e2e-preview
make web-typecheck
make web-lint
make web-build
make web-check
```

The client lists campaigns and opens campaign detail. It connects MetaMask and switches networks.
It supports campaign creation, contributions, finalization, milestone delivery, objections, release,
refunds, and creator withdrawal after all milestones complete. Creator credit stays in escrow until
then, so a later veto can still refund every donor in full. It shows Signing, Pending, ReceiptUnknown, Confirmed, Reverted,
WalletRejected, and Failed states. A receipt timeout keeps writes locked and retries only the receipt.
Deadline status uses the latest chain block timestamp.

## Deferred service plane

The project defers D1, R2, Alchemy webhooks, a Cloudflare Worker, Turnstile, and a production
indexer. The Weeks 5-6 client reads Anvil or Alchemy RPC directly. The contract remains the source
of truth.
See `docs/03-architecture.md` for the preserved projection design and its tradeoffs.

## The three numbers to remember

| Number | Meaning |
|---|---|
| **69%** | Gas share wasted by the naive per-donor voting design |
| **$79.80 vs $75.00** | L1 chain cost versus card fees for one $2,000 campaign |
| **0.02%** | Share of funds raised that the same campaign costs on an L2 |

## Deliberate exclusions

The gas optimization pass reduced the full lifecycle test from 676,426 to 630,020 gas, a 6.86%
saving. The read views and refund-solvency check changed bytecode layout, so the current snapshot
records 632,145 gas for that test. See `docs/gas-optimization-report.md`.

Out of scope for the whole project: fiat on-ramp, on-chain arbitration, ERC-20 contributions,
upgradeable contracts, privacy, and a production indexer.
