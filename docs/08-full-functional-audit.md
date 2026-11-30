# Full Functional Audit

Date: 30 November 2026

## Definition of done

The current checkout must pass contract tests, web unit tests, static checks, and the production build. It must also pass a fresh Anvil lifecycle through the browser. Wallet failures and responsive layouts must work. Existing uncommitted work stays in place.

## Verified gates

| Gate | Result |
|---|---|
| `forge test -vvv` | 52 passed, 0 failed across five suites |
| Fuzz invariants | Four passed, 64 runs and 2,048 calls per run |
| `forge snapshot --check` | Passed |
| `make demo` on a fresh Anvil node | Passed |
| `pnpm typecheck` | Passed |
| `pnpm lint` | Passed |
| `pnpm test` | 151 passed, 0 failed across nine files |
| `pnpm build` | Passed with separate app, viem, and Pixi chunks |
| `make web-e2e` | Full development lifecycle passed with live Anvil campaigns |
| `make web-e2e-preview` | Production-build smoke passed against the factory deployed by the harness |
| `make dev` and `make web-dev` | Both started Anvil or Vite. The audit stopped the resulting processes. |

The browser harness uses system Chromium with the sandbox enabled. It chooses free loopback ports, starts isolated Anvil and Vite processes, and builds the production client with the factory address that it just deployed. It injects a controlled EIP-1193 provider before wallet pages load. The provider proxies RPC calls to Anvil and emits account and chain changes.

The harness checks the empty ledger before campaign creation. It asserts chain state after writes. It captures browser errors and saves screenshots. It stops its processes when it finishes.

## Critical fixes

### Refund solvency

The old contract let the creator withdraw released credit before completion. A later veto still promised every donor a full refund. The campaign could become insolvent.

Creator credit now stays in escrow until `Completed`. A later veto can refund all donor principal. The creator receives all milestone credit and the creation deposit after the final release.

Evidence:

- Failing-before tests reported `next call did not revert as expected`.
- `test_VetoAfterReleaseRefundsEveryoneAndBlocksCreatorWithdrawal` now passes.
- The directed test releases milestone 1. It asserts that creator withdrawal still reverts. It then vetoes milestone 2 and asserts full donor refunds.
- The browser released milestone 1, vetoed milestone 2, and asserted a 10 ETH campaign-balance decrease after the donor refund. The failed-goal path also asserts its campaign-balance decrease.

### Transaction broadcast boundary

A wallet hash returns immediately after broadcast. Receipt polling is authoritative. A receipt timeout becomes `ReceiptUnknown` with the original hash, so writes stay locked and the user cannot resend the action by mistake. Explicit nonce errors returned before broadcast still produce actionable wallet guidance.

Nested revert evidence maps to `CONTRACT_REJECTED` before generic gas-estimation evidence. The client stops before wallet submission when gas estimation already proves that the contract will revert.

Evidence:

- `returns the broadcast hash without post-broadcast transaction lookups`
- `returns the available mined receipt despite a simulated nonce gap`
- Receipt tests use controlled RPC responses and do not infer chain state from nonce ordering.
- `stops before wallet submission when estimate gas reverts`
- Existing `ReceiptUnknown` tests check that writes stay locked.

### Signer state

Wallet account changes revoke stale write authorization. Each write stores the expected account. The adapter rejects a different signer before broadcast and starts a fresh wallet read.

### Stale asynchronous results

Wallet, campaign-list, detail, and transaction completions carry request generations. Detail reads carry selected-campaign guards. Detail refreshes coalesce instead of starting a new read every four seconds. Milestone reads run with bounded concurrency.

### Clipboard and form feedback

Clipboard denial returns a typed failure and manual-copy feedback. Campaign creation locks its form while the transaction is active.

### Alchemy RPC boundary

Remote RPC URLs must use HTTPS. The config boundary allows HTTP only for loopback hosts. The adapter reads campaign creation logs and milestone delivery logs in tested 2,000-block ranges. Both start at their deployment block. Milestone reads use bounded concurrency.

## Added test coverage

- Refund reentrancy.
- Creator withdrawal reentrancy.
- Release gas with 500 donors.
- Full browser campaign lifecycle with live Anvil campaigns.
- Empty ledger before campaign creation.
- Wrong network and network recovery.
- Wallet account change before signing.
- Wallet rejection.
- Reverted receipt.
- RPC write failure.
- Failed-goal refund.
- Directed veto-after-release refund-solvency test.
- Reload recovery.
- Live campaign layouts at mobile widths.
- 320 px width and 200% root font size.
- Dark and paper themes.
- Reduced motion.
- Accessible button names.
- Hold cancellation after window blur.
- Shortcut-dialog focus containment and restoration.
- SVG fallback when WebGL and WebGPU are unavailable.
- Audio resume after context suspension.
- Log-range boundaries and a nonzero deployment block.
- Production-build smoke.

## Effects and build changes

- The stage summary says `Raised`. It no longer labels gross lifetime contributions as the current escrow balance.
- The dot grid, pointer ripples, and completion rings are local to the Escrow Stage. No canvas covers the page.
- Running nodes show flow particles, pulse rings, glow, and a sweep spark. Completion and failure bursts remain.
- The completion burst releases its blur filter after 900 ms instead of retaining a GPU filter.
- The stage animation loop stops when the document is hidden. It renders the latest snapshot when the page returns.
- Audio resumes a suspended context on the next user gesture. Cues no longer start Tone's unused global transport.
- Press-and-hold actions cancel on window blur or a hidden document. The shortcuts dialog traps focus and restores it on close.
- Single-letter hotkeys no longer fire while focus is on ordinary interactive controls.
- Creator withdrawal appears only after completion.
- Pixi and viem have separate production chunks. The latest build emitted a 484.52 kB main chunk and a 570.93 kB Pixi chunk. These are chunk-size results, not measured runtime speedups.
- The stage accepts only WebGL. It uses the SVG fallback for reduced motion, unavailable WebGL, or a runtime render failure.
- The Graphics sweep replaces the custom shader. This removes unreliable shader retries and retained GPU resources.
- The proof drawer renders source lines from the current `Campaign.sol` file. A test fails when source lines drift.

## Demo path

Use `docs/07-demo-guide.md`.

The shortest contract demo is:

```bash
export PATH="$PATH:$HOME/.foundry/bin"
make demo
```

The repeatable browser demo is:

```bash
make web-e2e
```

The browser demo creates real campaigns on isolated Anvil. It uses a controlled EIP-1193 provider for account selection and wallet failures. It does not require a browser extension.

For a manual MetaMask demo, follow `docs/07-demo-guide.md`. Use local Anvil chain `31337`. Import only disposable Anvil test accounts.

## Weeks 5-6 requirement coverage

| Requirement | Current evidence |
|---|---|
| UI implementation | Campaign ledger, create form, campaign detail, Escrow Stage, milestone ledger, campaign controls, and transaction feedback render in the browser. Desktop, 390 px, 320 px, and 200% font checks pass. |
| Wallet connection setup | The viem adapter uses the injected EIP-1193 provider. It supports account reads, connect, account changes, wrong-network detection, network switching, and wallet rejection. |
| Smart contract integration via viem | The client reads factory and campaign state through viem. It submits create, contribute, finalize, deliver, object, release, refund, and withdraw intents. It reports success only from matching receipts. |
| Repository or source submission | The public repository is `https://github.com/hwngtr/milestone-dapp`. The submitted branch must contain the verified head. |

The automated wallet pass uses a controlled EIP-1193 provider. A real MetaMask extension pass remains a manual pre-demo check.

## Remaining limits

- This audit did not include a public Sepolia or zkSync deployment. That step needs approval and funded credentials.
- This audit did not run `make anvil-reset` because it clears local chain state.
- This audit did not include a real MetaMask extension pass. The browser tests use a controlled EIP-1193 provider and public Anvil keys. They do not test the extension's account picker, confirmation dialogs, or network UI.
- The project is not audited.
- `ReceiptUnknown` keeps the original hash and retries its receipt. If a wallet drops or replaces the transaction, the user must reload before retrying the intent.
- The campaign list is not paginated. A 1,000-campaign browser load was not tested.
- Physical-phone frame rate was not measured. Mobile checks used Chromium viewport emulation.
- D1, R2, webhooks, and the production indexer remain deferred.

## Evidence

- Decision trail: `.audit/full-functional-audit-2026-11-28.tsv`
- Sanitized session transcript: `.audit/full-functional-audit-2026-11-28-transcript.json`
- Readable local session transcript: `.audit/full-functional-audit-2026-11-28-transcript-readable.json`
- Contract decision: `.audit/full-functional-audit-2026-11-28-contract-decision.md`
- Browser screenshots and service log: `.audit/full-functional-audit-2026-11-28/`
- Repeatable browser harness: `scripts/e2e-local.cjs`
