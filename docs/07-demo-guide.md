# Demo Guide

## Goal

Show that a campaign holds donor ETH. Show that donors release milestone credit under contract rules. Show that no admin can move the funds.

## Repeatable browser demo

Run:

```bash
make web-e2e
```

The command starts an isolated Anvil node and a Vite server on free loopback ports. It deploys a fresh factory. For the production smoke, it builds the client with that deployed factory address. It injects a controlled EIP-1193 provider before each wallet page loads. The provider sends RPC calls to that Anvil node.

The run checks the empty ledger before it creates campaigns. It creates real campaigns through the browser. It then contributes, finalizes, delivers, releases, completes, withdraws, objects, cancels, and refunds through the same interface.

The run also checks:

- desktop and mobile layouts
- reduced motion
- dark and paper themes
- 320 px width and 200% root font size
- the SVG fallback when WebGL is unavailable
- accessible button names
- wallet rejection and a reverted receipt
- RPC write failure
- account change before signing
- wrong network and network recovery
- clipboard denial
- hold cancellation after window blur
- shortcut-dialog focus containment and restoration

The command saves screenshots and the service log under `.audit/full-functional-audit-2026-11-28/`. It stops its Anvil and Vite processes when it finishes.

Run the production-build smoke test with:

```bash
make web-e2e-preview
```

## Current interface

The masthead shows the configured network and wallet account. It also contains the theme, audio, motion, and keyboard-shortcut controls.

The campaign ledger reads `CampaignCreated` events from the configured RPC. Each row shows the campaign status, address, funding progress, and deadline. The create form sets the title, goal, deadline, challenge window, and milestone amounts.

A campaign detail shows the Escrow Stage and the milestone ledger. The Escrow Stage summarizes raised funds, milestone state, and creator credit. The milestone ledger shows evidence hashes, challenge windows, objection weight, and release state.

Campaign controls change with the contract state and selected account. The transaction panel reports signing, broadcast, receipt, rejection, revert, and failure states. The contract-proof drawer shows the current `Campaign.sol` source lines.

## Manual MetaMask demo

Use a local Anvil node for this demo. The standard Anvil keys are public test keys.

**Warning. Use these accounts only on local Anvil. Never send real funds to these addresses. Do not import these keys into a wallet that holds valuable assets.**

Start Anvil in a dedicated terminal:

```bash
export PATH="$PATH:$HOME/.foundry/bin"
make anvil
```

In a second terminal, deploy the factory and start Vite:

```bash
make web-install
cp apps/web/.env.example apps/web/.env
make deploy-local
make web-dev
```

Set `VITE_FACTORY_ADDRESS` in `apps/web/.env` to the printed factory address. Set `VITE_DEPLOYMENT_BLOCK` to the block that contains that deployment. A fresh local factory uses block 1.

Add this network to MetaMask:

- Network name: `Anvil`
- RPC URL: `http://127.0.0.1:8545`
- Chain ID: `31337`
- Currency symbol: `ETH`

Import two disposable accounts from the private keys printed by Anvil:

- Creator: `0x70997970C51812dc3A010C7d01b50e0d17dc79C8`
- Donor: `0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC`

Open the Vite URL. Select the creator account in MetaMask. Select **Connect wallet** if the app does not read the account automatically.

1. Create a campaign with a 10 ETH goal. Set milestone amounts to `4, 3, 3`. Set a one-day deadline and a one-day challenge window.
2. Select the donor account in MetaMask. Contribute 10 ETH.
3. Advance Anvil by one day and one second:

   ```bash
   cast rpc evm_increaseTime 86401 --rpc-url http://127.0.0.1:8545
   cast rpc evm_mine --rpc-url http://127.0.0.1:8545
   ```

4. Reload the page. Reopen the campaign. Select the donor account. Select **Finalize outcome**.
5. Select the creator account. Enter an evidence note. Select **Hash to 0x**. Select **Deliver with evidence hash** for milestone 1.
6. Advance chain time again. Reload the page. Select the donor account. Select **Release** for milestone 1.
7. Repeat the delivery and release steps for milestones 2 and 3. Select the creator before each delivery. Select the donor before each release.
8. Select the creator account. Select **Withdraw creator credit**. Check that the campaign status is `Completed`.

The transaction panel must show `Confirmed` only after Anvil returns a receipt.

## Refund demo

Create a second campaign and reach its goal. Release milestone 1. Deliver milestone 2.

Select the donor account. Hold **Object** for 1.2 seconds. Check that the campaign becomes `Canceled`. Hold **Claim refund**. Check that the donor receives the full 10 ETH.

Creator withdrawal is unavailable before completion. This rule keeps the full-refund promise solvent after an earlier release.

## Closing statement

> The factory has no owner, pause, upgrade, or admin withdrawal. Donors enforce the release rules. The contract keeps the refund promise solvent.
