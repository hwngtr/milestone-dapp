.PHONY: test snapshot anvil deploy-local demo web-install web-dev web-test web-typecheck web-lint web-build web-check

test:
	forge test -vvv

snapshot:
	forge snapshot

anvil:
	anvil

deploy-local:
	forge script deploy/DeployFactory.s.sol --rpc-url http://127.0.0.1:8545 --broadcast --private-key 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80 -vvv

demo:
	bash deploy/demo.sh

web-install:
	pnpm --dir apps/web install --frozen-lockfile

web-dev:
	pnpm --dir apps/web dev

web-test:
	pnpm --dir apps/web test

web-typecheck:
	pnpm --dir apps/web typecheck

web-lint:
	pnpm --dir apps/web lint

web-build:
	pnpm --dir apps/web build

web-check: web-typecheck web-lint web-test web-build
