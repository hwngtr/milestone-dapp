#!/usr/bin/env bash
# Deploy milestone-dapp to Cloudflare Pages on Ethereum Sepolia.
#
# Prerequisites:
#   1. Cloudflare API token (custom token, 30-day expiry):
#        Account -> Cloudflare Pages: Edit
#        Zone    -> DNS: Edit        (zone: hwngtr.dev only)
#        Zone    -> Zone: Read       (zone: hwngtr.dev only)
#      Export as CLOUDFLARE_API_TOKEN. CLOUDFLARE_ACCOUNT_ID is auto-detected
#      from the token when omitted.
#   2. A funded Sepolia deployer key (testnet only, >= ~0.01 ETH).
#      Export as DEPLOYER_KEY (0x...). Never a mainnet key.
#   3. Foundry (forge/cast) and pnpm on PATH.
#
# Usage:
#   CLOUDFLARE_API_TOKEN=... DEPLOYER_KEY=0x... \
#     bash deploy/cloudflare-deploy.sh [milestone.hwngtr.dev]
#
# The script deploys CampaignFactory to Sepolia, builds apps/web against the
# deployed factory, deploys to Pages project "milestone-dapp", and attaches
# the custom domain (DNS CNAME + Pages domain) via the Cloudflare API.
set -euo pipefail

DOMAIN="${1:-milestone.hwngtr.dev}"
PROJECT="milestone-dapp"
RPC_URL="${SEPOLIA_RPC_URL:-https://sepolia.drpc.org}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

: "${CLOUDFLARE_API_TOKEN:?Set CLOUDFLARE_API_TOKEN}"
: "${DEPLOYER_KEY:?Set DEPLOYER_KEY (funded Sepolia testnet key)}"

export PATH="$HOME/.config/.foundry/bin:$HOME/.foundry/bin:$PATH"
command -v forge >/dev/null || { echo "forge not found"; exit 1; }
command -v pnpm  >/dev/null || { echo "pnpm not found"; exit 1; }

echo "== 1. Deploy CampaignFactory to Sepolia ($RPC_URL)"
DEPLOY_OUT="$(forge script deploy/DeployFactory.s.sol \
  --rpc-url "$RPC_URL" --broadcast --private-key "$DEPLOYER_KEY" -vvv)"
echo "$DEPLOY_OUT" | tail -20
FACTORY="$(printf '%s' "$DEPLOY_OUT" | grep -m1 'CampaignFactory:' | awk '{print $2}')"
[ -n "${FACTORY:-}" ] || { echo "Failed to parse factory address from deploy output"; exit 1; }
# Exact deployment block from forge's broadcast artifact (contractAddress match).
DEPLOYMENT_BLOCK="$(python3 - "$FACTORY" <<'PY'
import glob, json, sys
target = sys.argv[1].lower()
for path in sorted(glob.glob("broadcast/DeployFactory.s.sol/*/run-latest.json"), reverse=True):
    try:
        data = json.load(open(path))
    except Exception:
        continue
    # forge writes blockNumber in receipts (hex), matched to the tx by hash.
    by_hash = {r.get("transactionHash"): r for r in data.get("receipts", [])}
    for tx in data.get("transactions", []):
        if (tx.get("contractAddress") or "").lower() == target:
            receipt = by_hash.get(tx.get("hash"))
            if receipt and receipt.get("blockNumber"):
                print(int(receipt["blockNumber"], 16))
                sys.exit(0)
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

echo "== 3. Deploy to Cloudflare Pages (project: $PROJECT)"
export CLOUDFLARE_API_TOKEN
if ! wrangler pages project list 2>/dev/null | grep -qi "$PROJECT"; then
  wrangler pages project create "$PROJECT" --production-branch main
fi
URL="$(wrangler pages deploy apps/web/dist --project-name "$PROJECT" --branch main 2>&1 | tee /tmp/milestone-pages-deploy.log | grep -m1 -oE 'https://[^ ]*pages\.dev' || true)"
echo "pages url: ${URL:-unknown (see log)}"

echo "== 4. Attach custom domain $DOMAIN (API; requires DNS:Edit + Zone:Read)"
ACCT_ID="${CLOUDFLARE_ACCOUNT_ID:-cc885ee90aa0a043b3921c4fc79ff6d0}"
if [ -z "$ACCT_ID" ]; then
  ACCT_ID="$(curl -fsS -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
    "https://api.cloudflare.com/client/v4/accounts" \
    | python3 -c 'import json,sys; print(json.load(sys.stdin)["result"][0]["id"])')"
fi
ZONE_ID="$(curl -fsS -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
  "https://api.cloudflare.com/client/v4/zones?name=$(echo "$DOMAIN" | sed 's/^[^.]*\.//')" \
  | python3 -c 'import json,sys; print(json.load(sys.stdin)["result"][0]["id"])')"
SUBHOST="$(echo "$DOMAIN" | cut -d. -f1)"
curl -fsS -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" -H 'Content-Type: application/json' \
  -X POST "https://api.cloudflare.com/client/v4/zones/$ZONE_ID/dns_records" \
  -d "{\"type\":\"CNAME\",\"name\":\"$SUBHOST\",\"content\":\"$PROJECT.pages.dev\",\"ttl\":1,\"proxied\":true,\"comment\":\"milestone-dapp Pages\"}" \
  >/dev/null || echo "CNAME may already exist; continuing"
curl -fsS -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" -H 'Content-Type: application/json' \
  -X POST "https://api.cloudflare.com/client/v4/accounts/$ACCT_ID/pages/projects/$PROJECT/domains" \
  -d "{\"name\":\"$DOMAIN\"}" >/dev/null || echo "Domain may already be attached; continuing"

echo "== Done. Live at https://$DOMAIN (DNS + cert propagation: a few minutes)."
