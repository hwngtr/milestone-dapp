#!/usr/bin/env bash
# Deploy milestone-dapp to Cloudflare Pages on Ethereum Sepolia.
#
# Cloudflare side is already configured (no API token needed):
#   - Pages project:  milestone-dapp        (id f51600d9-0213-4db5-ab47-ddfd707d6d80)
#   - Custom domain: milestone.hwngtr.dev   (status: active, cert issued)
#   - DNS: CNAME milestone -> milestone-dapp.pages.dev (proxied)
#   - Auth: `cf` CLI OAuth session (cf auth login). The upload uses the
#     OAuth access token decrypted from ~/.config/cloudflare/config/default.enc
#     via the GNOME keyring (secret-tool, service "cloudflare").
#
# Only input still needed: a funded Sepolia deployer private key.
# Usage:
#   DEPLOYER_KEY=0x... bash deploy/cloudflare-cf-deploy.sh
set -euo pipefail

PROJECT="milestone-dapp"
# Default: dRPC Sepolia (supports the app's multi-block eth_getLogs scan).
# Alchemy free tier caps eth_getLogs at 10 blocks, which breaks the ledger read;
# override with SEPOLIA_RPC_URL if using a paid RPC.
RPC_URL="${SEPOLIA_RPC_URL:-https://ethereum-sepolia-rpc.publicnode.com}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

: "${DEPLOYER_KEY:?Set DEPLOYER_KEY (funded Sepolia testnet key)}"
export PATH="$HOME/.config/.foundry/bin:$HOME/.foundry/bin:$PATH"
command -v forge >/dev/null || { echo "forge not found"; exit 1; }
command -v pnpm  >/dev/null || { echo "pnpm not found"; exit 1; }
command -v uv    >/dev/null || { echo "uv not found"; exit 1; }

echo "== 1. Deploy CampaignFactory to Sepolia ($RPC_URL)"
DEPLOY_OUT="$(forge script deploy/DeployFactory.s.sol \
  --rpc-url "$RPC_URL" --broadcast --private-key "$DEPLOYER_KEY" -vvv)"
echo "$DEPLOY_OUT" | tail -20
FACTORY="$(printf '%s' "$DEPLOY_OUT" | grep -m1 'CampaignFactory:' | awk '{print $2}')"
[ -n "${FACTORY:-}" ] || { echo "Failed to parse factory address"; exit 1; }
DEPLOYMENT_BLOCK="$(python3 - "$FACTORY" <<'PY'
import glob, json, sys
target = sys.argv[1].lower()
for path in sorted(glob.glob("broadcast/DeployFactory.s.sol/*/run-latest.json"), reverse=True):
    try: data = json.load(open(path))
    except Exception: continue
    by_hash = {r.get("transactionHash"): r for r in data.get("receipts", [])}
    for tx in data.get("transactions", []):
        if (tx.get("contractAddress") or "").lower() == target:
            receipt = by_hash.get(tx.get("hash"))
            if receipt and receipt.get("blockNumber"):
                print(int(receipt["blockNumber"], 16)); sys.exit(0)
sys.exit("factory not found in broadcast artifacts")
PY
)"
[ -n "${DEPLOYMENT_BLOCK:-}" ] || { echo "Failed to parse deployment block"; exit 1; }
echo "factory: $FACTORY  deployment_block: $DEPLOYMENT_BLOCK"

echo "== 2. Build frontend against Sepolia factory"
VITE_RPC_URL="$RPC_URL" VITE_CHAIN_ID=11155111 \
VITE_FACTORY_ADDRESS="$FACTORY" VITE_DEPLOYMENT_BLOCK="$DEPLOYMENT_BLOCK" \
VITE_NETWORK_NAME="Ethereum Sepolia" \
  pnpm --dir apps/web build

echo "== 3. Refresh cf OAuth token file and upload to Pages"
python3 - <<'PY'
import base64, json, subprocess
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
out = subprocess.run(["secret-tool","lookup","service","cloudflare","account","default"],
                     capture_output=True, text=True).stdout.strip()
key = base64.b64decode(json.loads(out)["key"])
env = json.load(open("/home/hwngtr/.config/cloudflare/config/default.enc"))
pt = AESGCM(key).decrypt(base64.b64decode(env["iv"]),
                         base64.b64decode(env["ciphertext"]) + base64.b64decode(env["tag"]), None).decode()
open("/tmp/.cf-oauth.json","w").write(json.dumps(json.loads(pt)))
PY
chmod 600 /tmp/.cf-oauth.json
uv run --with blake3 python3 deploy/pages-upload.py "$PROJECT" apps/web/dist

echo "== Done. Live at https://milestone.hwngtr.dev"
echo "factory: $FACTORY  block: $DEPLOYMENT_BLOCK"
