.PHONY: test snapshot anvil anvil-reset sync-time warp-window deploy-local demo dev web-install web-dev web-test web-e2e web-e2e-preview web-typecheck web-lint web-build web-check

test:
	forge test -vvv

snapshot:
	forge snapshot

anvil:
	anvil --block-time 5 --mixed-mining --state .anvil-state.json

anvil-reset:
	rm -f .anvil-state.json && echo "Removed .anvil-state.json. Clear MetaMask activity tab data for Anvil (31337) before sending the next transaction."

sync-time:
	cast rpc anvil_setNextBlockTimestamp $$(date +%s) --rpc-url http://127.0.0.1:8545 >/dev/null && cast rpc evm_mine --rpc-url http://127.0.0.1:8545 >/dev/null && echo "Synced Anvil chain time to current system clock."

warp-window:
	cast rpc evm_increaseTime 432001 --rpc-url http://127.0.0.1:8545 >/dev/null && cast rpc evm_mine --rpc-url http://127.0.0.1:8545 >/dev/null && echo "Advanced Anvil chain time by 5 days + 1s."

deploy-local:
	forge script deploy/DeployFactory.s.sol --rpc-url http://127.0.0.1:8545 --broadcast --private-key 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80 -vvv

demo:
	bash deploy/demo.sh

dev:
	bash deploy/dev.sh

web-install:
	pnpm --dir apps/web install --frozen-lockfile

web-dev:
	pnpm --dir apps/web dev

web-test:
	pnpm --dir apps/web test

web-e2e:
	pw-guard "pnpm --dir apps/web test:e2e"
	pnpm --dir apps/web test:e2e

web-e2e-preview:
	pw-guard "pnpm --dir apps/web test:e2e:preview"
	pnpm --dir apps/web test:e2e:preview

web-typecheck:
	pnpm --dir apps/web typecheck

web-lint:
	pnpm --dir apps/web lint

web-build:
	pnpm --dir apps/web build

web-check: web-typecheck web-lint web-test web-build
