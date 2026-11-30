#!/usr/bin/env bash
# Start persistent Anvil, deploy CampaignFactory if needed, and launch Vite.
# Stops Anvil cleanly on Ctrl+C.
set -euo pipefail

export PATH="$PATH:$HOME/.foundry/bin"

RPC="${ETH_RPC_URL:-http://127.0.0.1:8545}"
STATE_FILE=".anvil-state.json"
ANVIL_PID=""

anvil_ready() {
  curl -sf -X POST -H 'Content-Type: application/json' \
    --data '{"jsonrpc":"2.0","method":"eth_chainId","params":[],"id":1}' \
    "$RPC" 2>/dev/null | grep -q '0x7a69'
}

cleanup() {
  if [ -n "$ANVIL_PID" ] && kill -0 "$ANVIL_PID" 2>/dev/null; then
    kill -TERM "$ANVIL_PID" 2>/dev/null || true
    wait "$ANVIL_PID" 2>/dev/null || true
  fi
}

trap cleanup EXIT INT TERM

if ! anvil_ready; then
  echo "Starting Anvil on $RPC (mixed mining: instant tx + 5s block clock, state: $STATE_FILE)..."
  anvil --silent --block-time 5 --mixed-mining --state "$STATE_FILE" &
  ANVIL_PID=$!

  for _ in $(seq 1 30); do
    if anvil_ready; then
      break
    fi
    sleep 0.2
  done

  if ! anvil_ready; then
    echo "Anvil failed to start on $RPC." >&2
    exit 1
  fi
else
  echo "Using existing Anvil instance on $RPC."
fi

FACTORY_ADDR="0x5FbDB2315678afecb367f032d93F642f64180aa3"
DEPLOYMENT_BLOCK=1
if [ -f apps/web/.env ]; then
  ENV_FACTORY=$(grep -E '^VITE_FACTORY_ADDRESS=' apps/web/.env | head -n 1 | cut -d= -f2- | tr -d '\r')
  ENV_BLOCK=$(grep -E '^VITE_DEPLOYMENT_BLOCK=' apps/web/.env | head -n 1 | cut -d= -f2- | tr -d '\r')
  if [ -n "$ENV_FACTORY" ]; then
    FACTORY_ADDR="$ENV_FACTORY"
  fi
  if [ -n "$ENV_BLOCK" ]; then
    DEPLOYMENT_BLOCK="$ENV_BLOCK"
  fi
fi

CODE=$(cast code "$FACTORY_ADDR" --rpc-url "$RPC" 2>/dev/null || echo "0x")
if [ "$CODE" = "0x" ] || [ -z "$CODE" ]; then
  echo "Deploying CampaignFactory to $RPC..."
  DEPLOY_OUTPUT=$(make deploy-local)
  FACTORY_ADDR=$(printf '%s\n' "$DEPLOY_OUTPUT" | grep -oP 'CampaignFactory:\s+\K0x[0-9a-fA-F]{40}' | tail -1)
  if [ -z "$FACTORY_ADDR" ]; then
    echo "Could not read the deployed factory address." >&2
    exit 1
  fi
  echo "CampaignFactory deployed at $FACTORY_ADDR."
  DEPLOYMENT_BLOCK=$(cast block-number --rpc-url "$RPC")
else
  echo "CampaignFactory already deployed at $FACTORY_ADDR."
fi

VITE_FACTORY_ADDRESS="$FACTORY_ADDR" VITE_DEPLOYMENT_BLOCK="$DEPLOYMENT_BLOCK" pnpm --dir apps/web dev
