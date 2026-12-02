---
created: 2026-11-20
agent: opencode
project: milestone-dapp
kind: guide
---

# Remix Local Deployment Guide

Complete run-through for deploying the Milestone contracts in Remix IDE on a local chain.

## Prepare the files

The Remix-ready copy is at `/home/hwngtr/Documents/remix-upload/contracts/`:

```
contracts/
  Campaign.sol
  CampaignFactory.sol
  interfaces/
    ICampaign.sol
    ICampaignFactory.sol
```

These four files use `pragma solidity ^0.8.24;` so Remix's default compiler works. The original project files stay pinned at `0.8.24` for Foundry. A ZIP is at `/home/hwngtr/Documents/remix-upload/remix-upload.zip`.

Open <https://remix.ethereum.org>. In the File Explorer, create the folders `contracts` and `contracts/interfaces`, then create the four files and paste the matching content. Keep the subfolder: imports are relative paths.

## Compile

1. Click the Solidity Compiler icon (second on the left).
2. Compiler: `0.8.24` or the default `0.8.34` — both work with `^0.8.24`.
3. Tick **Enable optimization**, runs `20000`.
4. Click **Compile CampaignFactory.sol**. Green check means success.

The Foundry file `deploy/DeployFactory.s.sol` is not needed. In Remix, deploy `CampaignFactory` directly.

## Deploy the factory

1. Click Deploy & Run Transactions (third icon).
2. Environment: **Remix VM (Cancun)**. If read calls time out, switch to **Remix VM (Prague)** and redeploy.
3. Contract: `CampaignFactory`.
4. Constructor field `deposit_`: `10000000000000000` (0.01 ETH in wei).
5. Click **Deploy**.

The terminal shows a constructor transaction with a hash. Under Deployed Contracts, expand the factory and click `creationDeposit()`. It returns `10000000000000000`. If the call times out, ignore the timeout and repeat — this is a Remix VM glitch, not a contract fault.

## Create a campaign

Get a deadline ten minutes from now:

```bash
echo $(( $(date +%s) + 600 ))
```

In the deployed factory panel, expand `createCampaign` and fill:

| Field | Value |
|---|---|
| title | `"Testing"` |
| second string | `"r2://demo"` |
| goal | `10000000000000000000` |
| deadline | number from the command above |
| milestoneAmounts | `[4000000000000000000,3000000000000000000,3000000000000000000]` |
| challengeWindow | `90` |

Strings need double quotes. The array needs square brackets.

At the top of the Deploy & Run panel, set **VALUE** to `10000000000000000` wei. If you want to type `0.01`, change the unit dropdown to **ether first**, then type the number. Remix rejects decimals while the unit is wei.

Click **transact**. The new terminal line must show `value: 10000000000000000 wei`.

Success looks like: `status 1`, a `CampaignCreated` event, and a decoded output with the campaign address. Copy that address.

## Contribute

1. Contract dropdown: `Campaign`.
2. Paste the campaign address into **At Address**, click it.
3. Set VALUE to `10000000000000000` wei (10 ETH).
4. Click `contribute()`.

Check `totalRaised()` — it returns `10000000000000000000`. The ETH sits in the campaign contract, not the factory.

## Activate the campaign

In the Remix terminal at the bottom, advance time past the deadline:

```javascript
await ethers.provider.send("evm_increaseTime", [700])
await ethers.provider.send("evm_mine", [])
```

Call `finalizeOutcome()` from any account. `status()` becomes `2` (Active).

## Deliver, release, withdraw

1. From the creator account (the one that created the campaign), call:
   `deliver(0, 0x1111111111111111111111111111111111111111111111111111111111111111)`
   `milestoneStatus(0)` becomes `1` (ChallengeWindow).

2. Advance time again by 95 seconds with the two terminal commands above, using `95` instead of `700`.

3. Switch to a **different** account in the account dropdown and call `release(0)`. `milestoneStatus(0)` becomes `3`. A donor, not an admin, moves the payout.

4. Switch back to the creator account and call `withdraw()`. The creator receives 4 ETH; the campaign still holds 6 ETH plus the 0.01 ETH deposit.

## Troubleshooting

| Problem | Cause | Fix |
|---|---|---|
| ParserError about compiler version | Exact `pragma 0.8.24` with compiler 0.8.34 | Use the staging copy with `^0.8.24`, or select compiler 0.8.24 |
| `DepositRequired` | VALUE was 0 during `createCampaign` | Set VALUE to `10000000000000000` wei |
| `InvalidDeadline` | deadline is in the past | Generate a fresh future timestamp |
| `AmountsDoNotSumToGoal` | milestone amounts do not add to goal | Use 4/3/3 times 10^18 |
| `Loading runtime... TIMEOUT` | Remix VM call glitch | Ignore and repeat; switch VM version if it persists |
| Cannot type 0.01 in VALUE | unit is wei | Change unit to ether first, or type the wei integer |
