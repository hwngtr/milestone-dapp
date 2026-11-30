# Weeks 5-6 Verification

Date: 24 November 2026

This file records the first Weeks 5-6 browser pass. See `docs/08-full-functional-audit.md` for the current test counts and the repeatable browser harness.

## Environment

| Item | Value |
|---|---|
| Network | Anvil, chain ID `31337` |
| RPC | `http://127.0.0.1:8545` |
| Factory | `0x5fbdb2315678afecb367f032d93f642f64180aa3` |
| Factory deployment block | `1` |
| Canceled campaign | `0xb7a5bd0345ef1cc5e66bf61bdec17d2461fbd968` |
| Completed campaign | `0xeebe00ac0756308ac4aabfd76c05c4f3088b8883` |
| Frontend | Foldkit `0.171.0`, Effect `4.1.5`, viem `2.58.6` |

The browser pass used a local EIP-1193 provider backed by unlocked Anvil accounts. It exercised the real Foldkit UI, viem adapter, JSON-RPC calls, wallet request flow, and receipts. It did not exercise the MetaMask extension interface. A real MetaMask pass remains a Week 7 check.

## Automated checks

| Command | Result |
|---|---|
| `forge test` | 47 passed, 0 failed |
| `forge snapshot --check` | Passed |
| `pnpm --dir apps/web typecheck` | Passed |
| `pnpm --dir apps/web lint` | Passed |
| `pnpm --dir apps/web test` | 56 passed |
| `pnpm --dir apps/web build` | Passed |
| `git diff --check` | Passed |

The web suite contains 21 Story tests, 20 Scene tests, 5 configuration tests, 6 error-mapping tests,
and 4 receipt-boundary tests.

## Browser lifecycle

All writes below returned a transaction hash and then a successful receipt. The browser showed `Confirmed` only after the receipt arrived. The browser console recorded no errors.

| Block | Action | Transaction |
|---:|---|---|
| 1 | Deploy factory | `0xf6b16aa576eb768720e687dec11423ec1e17aaea0354a270926e84079084d92c` |
| 2 | Create canceled-path campaign | `0x390b95eb373a91938d14265d5f631f46a65fac8992128a18291082cddca2a78d` |
| 3 | Contribute 1 ETH | `0x16303a01070a48eb7dafc8b549e0a220f4f5a5aef017c5dc9cbdbf5b959b01d9` |
| 4 | Contribute 9 ETH | `0x03d220d6f8b12abb3731c30efef56d87188432e9674d1d39df0b2f7583f7b128` |
| 6 | Finalize funding outcome | `0x50a5728bfc2bee39ce6a61f357b1f063a3a8bf0e6b0075b6820eeb01ca6ee705` |
| 7 | Deliver milestone 0 | `0xb04c14d7351cc002bfeff13e90f7c3be7d1591d90ea893011def4974ebcdf77f` |
| 8 | Object and reach quorum | `0x41e6a9b1c73877a1408b4cbe234738c0ebc94c5d1c449e89f2354ccaf551a786` |
| 9 | Claim refund | `0x6317c9ada4e557e2004e320b8d517809caa9eca49ee649d673fbb1f3238d2db1` |
| 10 | Create completed-path campaign | `0x2df2a0f4a03a49b7a695dd9106598edd164c80a668a16f887b520ef785c798a3` |
| 11 | Contribute 1 ETH | `0x7fe287a065d2f7676a0687deb8a21404f7319c1ee6067e531697d5b56d431acd` |
| 13 | Finalize funding outcome | `0x2afe1ae8023af8a47bca9691faa42f4f31b915202ac1a8b507308f3273d88568` |
| 14 | Deliver milestone 0 | `0x4abf8ce3da3d2dccaa293e8ff19ad5693b372b09e9073b53e9d54cd464ca1b83` |
| 16 | Release milestone 0 | `0xafff0f1e185ee2bb59f5b14f53963beba98ac802f023e66de22e720f82fd733c` |
| 17 | Withdraw creator credit | `0x892449db6d490af924c7d9a48304f7d50e48abe541d32a28c29924ea6a4fe02c` |

The canceled campaign ended with status `Canceled` and the donor contribution reduced to zero after refund. The completed campaign ended with status `Completed`, zero creator credit after withdrawal, and zero contract balance.

## Responsive layout

The mobile check used a 390 by 844 viewport. The page width and document scroll width were both 390 pixels. No horizontal overflow appeared. The browser recorded no page errors.

![Anvil ledger on desktop](weeks-5-6/anvil-ledger-desktop.jpg)

![Anvil ledger on mobile](weeks-5-6/anvil-ledger-mobile.png)

![Campaign detail on mobile](weeks-5-6/anvil-detail-mobile.png)

## Remaining checks

- Connect with the MetaMask extension and approve a real wallet prompt.
- Deploy to Ethereum Sepolia through Alchemy and repeat the lifecycle.
- Deploy to zkSync Sepolia and measure gas for the report.
- Decide whether to add the deferred D1, R2, webhook, and Cloudflare service plane.
