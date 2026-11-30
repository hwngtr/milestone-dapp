# System Architecture

Three diagrams carry this document: `system-architecture-min.png`, `campaign-lifecycle.png`,
`tx-lifecycle.png`.

## Implementation status

Weeks 5-6 ship a Foldkit 0.171.0 client with Effect 4.1.5 and viem 2.58.6. The client reads Anvil
or an Alchemy RPC endpoint directly. It uses the injected EIP-1193 provider for writes. One
`ChainService` port separates domain code from viem.

The project defers D1, R2, Alchemy webhooks, a Cloudflare Worker, Turnstile, and a production
indexer. The projection design remains below because it explains the original locality and ingest
argument. It is not part of the current runtime.

## Shape of the system

Two planes, one boundary.

```
TRUST PLANE   contracts, balances, state transitions   (authoritative, slow, public)
──────────────────────── trust boundary ────────────────────────
SERVICE PLANE wallets, RPC, edge cache, file storage, UI (convenience, fast, disposable)
```

Anything in the service plane may lie, stall, or vanish. The system must remain correct and usable
when it does.

## Component responsibilities

| Component | Owns | Must never own |
|---|---|---|
| `CampaignFactory` | Campaign creation, registry, clone deployment | Funds of any campaign |
| `Campaign` (clone) | Contributions, milestone state, challenge window, veto⇒cancel, payouts, refunds | Anything outside its own campaign |
| Foldkit + Vite app | Rendering, form validation, intent display | Signing, balances, truth about state |
| Effect transaction machine | Transaction state and typed errors | Business rules, which live in the contract |
| ChainService + viem adapter | RPC reads, wallet writes, receipt polling | Domain rules or a second provider port |
| Edge gateway Worker, deferred | `/rpc`: key hiding, `eth_*` allowlist, per-IP budget. `/api`: D1 reads. `/webhooks/alchemy`: verified ingest | Keys, funds, authority over state |
| Ingest, deferred | Event delivery into the projection and INV-1 checking | Authority. Rebuildable from genesis |
| D1, deferred | Event projection: campaign lists, history, locality | Source of truth |
| R2, deferred | Cover images and evidence files | Integrity. The hash lives on-chain |
| Turnstile, deferred | Anti-spam on campaign creation | Contract-level anti-spam |

## Why these technologies

| Layer | Choice | Why | Rejected |
|---|---|---|---|
| Contracts | Solidity 0.8.x, Foundry | Graded requirement. Fuzz and invariant testing. Gas snapshots | Hardhat (slower tests), Vyper (less tooling) |
| Chain | zkSync Sepolia primary, Ethereum Sepolia baseline | L2 is the only place the cost model works. L1 baseline gives the comparison | L1 only (cost model forbids it) |
| Frontend | Foldkit + Vite + Effect | One Model and Message union keep wallet, reads, forms, and writes explicit | React state booleans that report success before a receipt |
| Tx state | Effect 4 | Effect types each state and uses tagged errors | `useState` booleans |
| RPC | viem + Alchemy HTTP | Typed contract calls, event parsing, and receipt polling against Anvil or Alchemy | Ethers.js and a custom RPC layer |
| Edge, deferred | Cloudflare Workers | One boundary for `/rpc`, `/api`, and webhook ingest in the planned projection | Next.js server routes and two separate Workers |
| Storage, deferred | R2 + D1 | Hash-anchored files and a projection that can survive a provider outage | IPFS and Postgres |
| Ingest, deferred | Alchemy webhooks + Cloudflare Cron | At-least-once delivery requires an idempotent consumer. The reconciler closes gaps | A Go indexer |

Hugo is a static site generator. It cannot sign transactions or hold wallet state, so it is not
the dApp frontend. It is used only for the project page that links the report, demo video, and
deployment addresses.

Only `apps/web/src/adapters/viem.ts` imports viem. It implements the `ChainService` port for
wallet snapshots, contract reads, log parsing, writes, and receipts. `config.ts` selects Anvil or
an Alchemy HTTP endpoint. The provider vendor stays outside the domain modules.

A browser-visible Alchemy key is not secret. The deployment must restrict it to the app domain and
set a spending limit. The deferred Worker would move key handling to a server boundary.

## On-chain design

`CampaignFactory`: deploy an EIP-1167 minimal clone of one implementation, initialise it, record it.
The factory has no function that can move a campaign's funds. No owner-withdraw, no pause, no
upgrade. Deliberate. This is the security claim of the whole project.

`Campaign`: `contribute`, `deliver`, `release`, `object`, `claimRefund`, `withdraw`. `sweepDust`
was cut in Week 3: forced ETH (selfdestruct) leaves dust in the contract forever, and no path
should exist that pays it anywhere — the `Failed`/`Canceled` dust is the honest cost of an
immutable, keyless contract.

Contribution rule: contributions are capped at the goal. Money that would exceed the goal is
refused at the door, because once the campaign activates, excess has no exit; the contract never
accepts funds it cannot return.

Accounting rule: the contract's ETH balance equals the locked creation deposit (until the
creator claims it) plus `totalRaised - creatorWithdrawn - refundsWithdrawn`. Forced ETH can only
push the balance *above* this line, so the invariant is an inequality. Week 3 fuzzes the exact
form over contributions and refunds; Week 4 extends it across releases. This is invariant INV-1.

Milestone structs pack into one slot each (`uint96 amount`, `uint40 deliveredAt`, `uint96
objectionWeight`, `uint8 status` = 240 bits). Tight packing is a course pattern and saves about
20k gas per milestone.

Lifecycle:

```
Funding -> Failed                                    (deadline passed, goal missed)
Funding -> Active -> challenge window -> Released     (window expires without quorum)
                  -> Canceled                        (objection quorum reached; milestone
                                                      vetoed, all funds pull-refundable)
```

A veto never freezes funds. The quorum's power is deliberately blunt: it rejects the milestone
and cancels the campaign, and every donor withdraws their exact contribution. Creator credit
stays in escrow until `Completed`; this keeps the full-refund promise solvent even when a later
milestone is vetoed after an earlier release. No key ever moves donor funds except back to
donors, so the thesis holds in the worst case, not only the happy one.
The quorum rule is fixed, not a per-campaign knob: a veto needs a majority of the money, strictly
more than half of `totalRaised` (`totalRaised / 2 + 1`). Because a single donor's weight is
capped by their contribution, no minority whale can cancel alone; the only donor who can veto
unilaterally is one who personally funded most of the campaign — and the majority funder of the
money at risk refusing to let it be spent is coherent, not griefing. The rule is derived from
`totalRaised` at veto time, so it occupies no storage and the factory interface takes no extra
parameter. The challenge window length remains the only timing knob. `docs/04-security-preview.md`
records the residual griefing trade-off.

Objection weight is contribution-weighted. Contributions are only accepted during `Funding`, so a
donor cannot buy objection weight after delivery. The attack surface is closed by the state
machine, not by a check.

Why optimistic release: per-donor approval of every milestone is the obvious mechanism and the
cost model rejected it. Design A costs $256.20 per campaign on L1, 12.81% of funds. Design B
costs $79.80, 3.99%. The difference is 69% of gas spent on confirming work donors can already
see. Optimistic release also changes the UX: a donor never signs in the happy path. Silence is
consent; dissent is a signal.

## Off-chain design

### Implemented in Weeks 5-6

The client reads the configured JSON-RPC endpoint directly. viem loads `CampaignCreated` logs from
the deployment block, reads campaign and milestone views at one latest block, and polls transaction
receipts. The root Model stores the latest block timestamp. Deadline and challenge-window status
use that timestamp, not browser time.

The write path is UI Message, Effect Command, `ChainService`, viem wallet client, RPC node, then
contract. The browser wallet signs locally through an injected EIP-1193 provider. A local MetaMask
profile can import disposable Anvil test accounts on chain 31337. The application does not store
those keys. A successful write reaches `Confirmed` only after viem returns a successful receipt.

The UI refreshes the ledger, factory time, and selected campaign after a receipt. It does not use a
websocket. A focused campaign refreshes on a four-second timer. Wallet events request a fresh
account and chain snapshot.

### Deferred projection design

The original service-plane argument remains valid. Campaign history, milestone states, objection
weights, and evidence hashes are facts the project can rebuild from events. A D1 projection gives
those facts locality during a provider outage. Block height and transaction receipts are liveness
that the project rents from an RPC provider.

The planned read path is UI to `/api` on a Cloudflare Worker, then D1. Alchemy webhooks and a
Cloudflare Cron reconciler would both call one idempotent projection function. The reconciler would
replay from the last applied block and compare `getBalance` with projected totals for INV-1.
Rebuild would truncate the projection and replay from the deployment block.

D1 tables would be `campaigns`, `contributions`, `milestones`, and `objections`. R2 would hold files
while the chain keeps the evidence hash. Neither service is required for the current client.

## Trust boundary and degradation

| Failure | Effect | System behaviour |
|---|---|---|
| RPC provider down | Reads and receipt polling fail | Adapter returns a typed RPC error. The UI offers a retry for reads. A post-broadcast receipt failure becomes `ReceiptUnknown` and keeps writes locked |
| Wallet rejects | No transaction hash | Client sets the transaction to `WalletRejected`. No receipt is claimed |
| Wallet is on the wrong chain | Write attempt | Client disables writes, shows the expected chain, and offers a network switch |
| Receipt delay or timeout | Transaction hash exists | viem polls every two seconds. On failure, the client shows `ReceiptUnknown`, keeps writes locked, and retries only the receipt with the same hash |
| Reorg | Latest reads can change | Client refreshes chain state. It does not claim finalized-depth finality |
| D1 down, deferred | Projection reads would fail | Planned Worker would fall back to direct RPC reads |
| Webhook dropped, deferred | Projection would become stale | Planned Cron reconciler would replay from the last applied block |
| R2 object deleted, deferred | Evidence file would be unavailable | Chain keeps the hash. The UI can show the hash without the file |
| Contract bug | Permanent | No admin key and no upgrade. Tests are the only safety net |

## Deployment topology

| Environment | Chain | Frontend | Ingest | Purpose |
|---|---|---|---|---|
| Local | Anvil, chain 31337 | Vite dev server | none | Development and `make demo` |
| Sepolia baseline | Ethereum Sepolia | Static Vite build with Alchemy RPC | none | Planned measured-gas comparison |
| zkSync Sepolia | zkSync Sepolia | Static Vite build | none | Planned L2 demo |
| Cloudflare preview | Any supported chain | Cloudflare deployment | D1, R2, webhooks | Deferred |

The current client has no public deployment. Gas and cost results must be recorded per environment
in the report, with block numbers. A future Worker can add key restrictions, a projection, and file
storage without changing the `ChainService` boundary.

## Open questions

### Week 3 interface deltas (implemented)

Implementation revealed a handful of gaps in the pinned Week 1–2 interfaces. All are additive:

- Events `CampaignActivated` and `CampaignCompleted`: the indexer needs the goal-met and
  completion transitions even when no donor or creator acts.
- `finalizeOutcome()`: permissionless materialization of the deadline outcome, so the
  `Funding → Active/Failed` event always exists to subscribe to.
- Errors `AlreadyInitialized` (clone takeover, T11), `UnknownMilestone`,
  `MilestoneAlreadyObjected` (double-count guard on objection weight), `MilestoneAlreadyReleased`,
  `TransferFailed`; factory error `InvalidChallengeWindow`.
- `initialize` remains off the donor-facing interface: it is clone plumbing, called by the
  factory through the concrete implementation type.

1. ~~Quorum by money or by voice?~~ Answered in Week 2 review: by money, and fixed at a majority.
   The veto quorum is strictly more than half of `totalRaised` (`totalRaised / 2 + 1`), derived
   from the accounting total rather than stored or configured. Voice-weighting makes a $5 donor
   equal to a $5,000 donor in deciding where *their shared money* goes; money-weighting is the
   fair rule for escrow, and the majority bar removes the whale-veto problem the veto⇒cancel rule
   would otherwise create.
2. ~~Should a disputed milestone be releasable by a supermajority of donors, or only resolvable
   off-chain?~~ Answered in Week 2 review: no. Dispute freezes had no legitimate terminal without
   on-chain arbitration, which is out of scope. A quorum now vetoes the milestone and cancels the
   campaign; all unwithdrawn funds become pull-refundable. Blunt, honest, and no stuck state.
3. Is the evidence hash enough? A hash proves the file did not change; it does not prove the file
   is true. No on-chain system fixes that without an oracle.

## Mermaid source (for Obsidian)

```mermaid
flowchart TB
  subgraph S["Service plane, current client"]
    direction LR
    C["Foldkit client"]
    V["Effect ChainService + viem"]
    W["MetaMask"]
    RPC["Alchemy or Anvil RPC"]
    C --> V
    W -->|"signed writes"| V
    V -->|"reads and receipts"| RPC
  end
  subgraph T["Trust plane, authoritative"]
    direction LR
    N["JSON-RPC node"]
    F["CampaignFactory"]
    M["Campaign clone"]
    Funds["Escrowed ETH"]
    RPC --> N
    N --> F
    N --> M
    M --> Funds
  end
  subgraph D["Deferred service plane"]
    direction LR
    GW["Cloudflare Worker"]
    D1[("D1 projection")]
    R2[("R2 files")]
    RPC -.->|"planned webhook"| GW
    GW --> D1
    GW --> R2
    D1 -.->|"planned domain reads"| C
  end
```

The current client reaches the trust plane through one configured RPC endpoint. The deferred
services add locality and file storage. They do not gain authority over contract state or funds.