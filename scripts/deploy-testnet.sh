#!/usr/bin/env bash
# OrbitalPay — one-command Stellar Testnet deployment.
#
# Builds all four Soroban contracts, creates/funds disposable testnet keys,
# deploys the contracts + demo USDC/EURC Stellar Asset Contracts, configures
# policy & oracle feeds, mints and deposits demo liquidity, and writes:
#   deployments/testnet.json
#   web/src/lib/testnet-deployments.json
#   web/.env.local
#
# Requirements: stellar CLI (v30+), cargo/rust, node 20+.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONTRACTS="$ROOT/contracts"
NETWORK="${STELLAR_NETWORK:-testnet}"
RPC_URL="${STELLAR_RPC_URL:-https://soroban-testnet.stellar.org}"
HORIZON_URL="${STELLAR_HORIZON_URL:-https://horizon-testnet.stellar.org}"
PASSPHRASE="Test SDF Network ; September 2015"
WASM_DIR="$CONTRACTS/target/wasm32v1-none/release"

OWNER_KEY="orbitalpay-owner"
MERCHANT_KEY="orbitalpay-merchant"
SUPPLIER_KEY="orbitalpay-supplier"
DEPLOYER_KEY="orbitalpay-deployer"
X402_PAYER_KEY="orbitalpay-x402-agent"

say() { printf "\n\033[1;35m▸ %s\033[0m\n" "$*"; }
ok() { printf "\033[1;32m  ✓ %s\033[0m\n" "$*"; }

command -v stellar >/dev/null || { echo "stellar CLI is required: https://developers.stellar.org/docs/tools/cli"; exit 1; }
command -v node >/dev/null || { echo "node 20+ is required"; exit 1; }

ensure_key() {
  local name="$1" fund="${2:-yes}"
  if ! stellar keys address "$name" >/dev/null 2>&1; then
    if [ "$fund" = "yes" ]; then
      stellar keys generate "$name" --network "$NETWORK" --fund >/dev/null
    else
      stellar keys generate "$name" --network "$NETWORK" >/dev/null
    fi
    ok "created + funded key: $name"
  else
    ok "reusing key: $name"
  fi
}

say "Building Soroban contracts (release Wasm)"
(cd "$CONTRACTS" && stellar contract build >/dev/null)
for w in policy_signer price_guard x402_escrow smart_account; do
  [ -f "$WASM_DIR/$w.wasm" ] || { echo "missing $WASM_DIR/$w.wasm"; exit 1; }
done
ok "Wasm built"

say "Preparing testnet identities"
ensure_key "$OWNER_KEY" yes
ensure_key "$DEPLOYER_KEY" yes
ensure_key "$MERCHANT_KEY" yes
ensure_key "$X402_PAYER_KEY" yes
if ! stellar keys address "$SUPPLIER_KEY" >/dev/null 2>&1; then
  stellar keys generate "$SUPPLIER_KEY" --network "$NETWORK" >/dev/null
  stellar keys fund "$SUPPLIER_KEY" --network "$NETWORK" >/dev/null
  ok "created + funded key: $SUPPLIER_KEY"
fi

OWNER="$(stellar keys address "$OWNER_KEY")"
MERCHANT="$(stellar keys address "$MERCHANT_KEY")"
SUPPLIER="$(stellar keys address "$SUPPLIER_KEY")"
DEPLOYER="$(stellar keys address "$DEPLOYER_KEY")"
X402_PAYER="$(stellar keys address "$X402_PAYER_KEY")"

# Generate a fresh software P-256 passkey for the autonomous agent (unless supplied).
if [ -n "${PASSKEY_PUBKEY:-}" ] && [ -n "${PASSKEY_D:-}" ]; then
  PK_PUB="$PASSKEY_PUBKEY"; PK_D="$PASSKEY_D"; PK_X="${PASSKEY_X:-}"; PK_Y="${PASSKEY_Y:-}"
else
  PK_JSON="$(node -e 'const c=require("crypto");const{privateKey}=c.generateKeyPairSync("ec",{namedCurve:"prime256v1"});const j=privateKey.export({format:"jwk"});const p=Buffer.concat([Buffer.from([4]),Buffer.from(j.x,"base64url"),Buffer.from(j.y,"base64url")]);console.log(JSON.stringify({pub:p.toString("hex"),d:j.d,x:j.x,y:j.y}))')"
  PK_PUB="$(node -e 'console.log(JSON.parse(process.argv[1]).pub)' "$PK_JSON")"
  PK_D="$(node -e 'console.log(JSON.parse(process.argv[1]).d)' "$PK_JSON")"
  PK_X="$(node -e 'console.log(JSON.parse(process.argv[1]).x)' "$PK_JSON")"
  PK_Y="$(node -e 'console.log(JSON.parse(process.argv[1]).y)' "$PK_JSON")"
fi
ok "agent passkey ready"

deploy() {
  local wasm="$1" source="$2"; shift 2
  local out
  out="$(stellar contract deploy --wasm "$wasm" --source-account "$source" --network "$NETWORK" -- "$@" 2>&1)"
  local id
  id="$(printf '%s\n' "$out" | grep -E '^C[A-Z2-7]{55}$' | tail -n 1)"
  if [ -z "$id" ]; then printf '%s\n' "$out" >&2; echo "deployment failed"; exit 1; fi
  printf '%s' "$id"
}

say "Deploying PolicySigner"
POLICY_ID="$(deploy "$WASM_DIR/policy_signer.wasm" "$OWNER_KEY" --owner "$OWNER" --max_tx_amount 500000000 --daily_limit 2000000000)"
ok "policy-signer: $POLICY_ID"

say "Deploying PriceGuard"
PRICE_ID="$(deploy "$WASM_DIR/price_guard.wasm" "$OWNER_KEY" --admin "$OWNER" --max_staleness_secs 3600 --max_deviation_bps 200)"
ok "price-guard:  $PRICE_ID"

say "Deploying X402Escrow"
ESCROW_ID="$(deploy "$WASM_DIR/x402_escrow.wasm" "$OWNER_KEY" --admin "$OWNER")"
ok "x402-escrow:  $ESCROW_ID"

say "Deploying SmartAccount (passkey + guardrails)"
SMART_ID="$(deploy "$WASM_DIR/smart_account.wasm" "$DEPLOYER_KEY" --owner "$OWNER" --passkey_pubkey "$PK_PUB" --policy_signer "$POLICY_ID" --price_guard "$PRICE_ID")"
ok "smart-account: $SMART_ID"

say "Deploying demo USDC + EURC Stellar Asset Contracts"
USDC_ID="$(stellar contract asset deploy --asset "USDC:$OWNER" --source-account "$OWNER_KEY" --network "$NETWORK" 2>&1 | grep -E '^C[A-Z2-7]{55}$' | tail -n 1)"
EURC_ID="$(stellar contract asset deploy --asset "EURC:$OWNER" --source-account "$OWNER_KEY" --network "$NETWORK" 2>&1 | grep -E '^C[A-Z2-7]{55}$' | tail -n 1)"
[ -n "$USDC_ID" ] && [ -n "$EURC_ID" ] || { echo "token deployment failed"; exit 1; }
ok "USDC SAC: $USDC_ID"
ok "EURC SAC: $EURC_ID"

say "Creating merchant stablecoin trustlines"
for key in "$MERCHANT_KEY" "$SUPPLIER_KEY"; do
  for asset in USDC EURC; do
    stellar tx new change-trust --source-account "$key" --network "$NETWORK" --line "$asset:$OWNER" >/dev/null 2>&1 || true
  done
done
stellar tx new change-trust --source-account "$X402_PAYER_KEY" --network "$NETWORK" --line "USDC:$OWNER" >/dev/null 2>&1 || true
ok "trustlines ready"

say "Configuring policy allowlist + oracle feeds"
stellar contract invoke --id "$POLICY_ID" --source-account "$OWNER_KEY" --network "$NETWORK" -- set_merchant --owner "$OWNER" --merchant "$MERCHANT" --allowed true >/dev/null
stellar contract invoke --id "$POLICY_ID" --source-account "$OWNER_KEY" --network "$NETWORK" -- set_merchant --owner "$OWNER" --merchant "$SUPPLIER" --allowed true >/dev/null

NOW="$(date +%s)"
while read -r pair r1 r2; do
  stellar contract invoke --id "$PRICE_ID" --source-account "$OWNER_KEY" --network "$NETWORK" -- update_feeds --admin "$OWNER" --pair "$pair" --reflector_price "$r1" --redstone_price "$r2" --observed_at "$NOW" >/dev/null
  ok "feed $pair = $r1 / $r2"
done <<'EOF'
USDC_USD 10000000 10000000
EURC_USD 10840000 10850000
USD_UGX 36840000000 36860000000
USD_KES 1294000000 1296000000
USD_TZS 26450000000 26550000000
EURC_UGX 39930000000 39960000000
EOF

say "Funding demo liquidity (5,000 USDC + 1,000 EURC vault, 100 USDC x402 payer)"
# The issuer G-account has an unlimited SAC balance, so no mint call is needed:
# a SAC transfer from the issuer creates the recipient's balance directly.
stellar contract invoke --id "$SMART_ID" --source-account "$OWNER_KEY" --network "$NETWORK" -- deposit --from "$OWNER" --token "$USDC_ID" --amount 50000000000 >/dev/null
stellar contract invoke --id "$SMART_ID" --source-account "$OWNER_KEY" --network "$NETWORK" -- deposit --from "$OWNER" --token "$EURC_ID" --amount 10000000000 >/dev/null
stellar contract invoke --id "$USDC_ID" --source-account "$OWNER_KEY" --network "$NETWORK" -- transfer --from "$OWNER" --to "$X402_PAYER" --amount 1000000000 >/dev/null
ok "vault + x402 payer funded"

say "Writing deployment manifests"
export NETWORK RPC_URL HORIZON_URL PASSPHRASE SMART_ID POLICY_ID PRICE_ID ESCROW_ID USDC_ID EURC_ID
export OWNER MERCHANT SUPPLIER DEPLOYER X402_PAYER PK_PUB PK_D PK_X PK_Y
export OWNER_SECRET="$(stellar keys secret "$OWNER_KEY")"
export MERCHANT_SECRET="$(stellar keys secret "$MERCHANT_KEY")"
export SUPPLIER_SECRET="$(stellar keys secret "$SUPPLIER_KEY")"
export DEPLOYER_SECRET="$(stellar keys secret "$DEPLOYER_KEY")"
export X402_PAYER_SECRET="$(stellar keys secret "$X402_PAYER_KEY")"

cd "$ROOT"
node <<'NODE'
const fs = require('fs');
const path = require('path');
const root = process.cwd();
const e = process.env;
const dep = {
  network: e.NETWORK,
  networkPassphrase: e.PASSPHRASE,
  rpcUrl: e.RPC_URL,
  horizonUrl: e.HORIZON_URL,
  deployedAt: new Date().toISOString(),
  note: 'Stellar Testnet deployment for the hackathon demo. Secrets are disposable testnet keys — never reuse in production.',
  contracts: { smartAccount: e.SMART_ID, policySigner: e.POLICY_ID, priceGuard: e.PRICE_ID, x402Escrow: e.ESCROW_ID },
  tokens: {
    USDC: { contractId: e.USDC_ID, asset: `USDC:${e.OWNER}`, issuer: e.OWNER, code: 'USDC', decimals: 7 },
    EURC: { contractId: e.EURC_ID, asset: `EURC:${e.OWNER}`, issuer: e.OWNER, code: 'EURC', decimals: 7 },
  },
  accounts: {
    owner: { publicKey: e.OWNER, secretKey: e.OWNER_SECRET, role: 'SmartAccount owner / oracle relayer / token issuer' },
    merchant: { publicKey: e.MERCHANT, secretKey: e.MERCHANT_SECRET, role: 'Kampala Cloud Compute merchant' },
    supplier: { publicKey: e.SUPPLIER, secretKey: e.SUPPLIER_SECRET, role: 'Nairobi Logistics API merchant' },
    deployer: { publicKey: e.DEPLOYER, secretKey: e.DEPLOYER_SECRET, role: 'Contract deployer / x402 facilitator fee sponsor' },
    x402Payer: { publicKey: e.X402_PAYER, secretKey: e.X402_PAYER_SECRET, role: 'Standard x402 payer (funded testnet G-account for @x402/fetch e2e)' },
  },
  x402: {
    scheme: 'exact',
    network: 'stellar:testnet',
    protocolVersion: 2,
    facilitator: 'self-hosted @x402/stellar exact scheme (Stellar Testnet)',
    facilitatorAddress: e.DEPLOYER,
    payerAddress: e.X402_PAYER,
    note: 'Facilitator sponsors fees and submits the payer-signed Soroban transfer. The facilitator key never controls payer funds.',
  },
  passkey: { demo: { publicKeyHex: e.PK_PUB, d: e.PK_D, x: e.PK_X, y: e.PK_Y, label: 'OrbitalPay Agent Passkey', credentialId: 'orbitalpay-demo-agent-passkey' } },
  policy: { maxTxAmount: '50', dailyLimit: '200', maxDeviationBps: 200, maxStalenessSecs: 3600 },
  merchants: [
    { id: 'kampala-cloud', name: 'Kampala Cloud Compute', address: e.MERCHANT, category: 'Cloud infrastructure', corridor: 'UGX_MTN', allowlisted: true },
    { id: 'nairobi-logistics', name: 'Nairobi Logistics API', address: e.SUPPLIER, category: 'Logistics & customs', corridor: 'KES_MPESA', allowlisted: true },
  ],
  feeds: {
    USDC_USD: { reflector: '10000000', redstone: '10000000' },
    EURC_USD: { reflector: '10840000', redstone: '10850000' },
    USD_UGX: { reflector: '36840000000', redstone: '36860000000' },
    USD_KES: { reflector: '1294000000', redstone: '1296000000' },
    USD_TZS: { reflector: '26450000000', redstone: '26550000000' },
    EURC_UGX: { reflector: '39930000000', redstone: '39960000000' },
  },
};
fs.mkdirSync(path.join(root, 'deployments'), { recursive: true });
fs.writeFileSync(path.join(root, 'deployments/testnet.json'), JSON.stringify(dep, null, 2));
const pub = JSON.parse(JSON.stringify(dep));
pub.accounts = Object.fromEntries(Object.entries(dep.accounts).map(([k, v]) => [k, { publicKey: v.publicKey, role: v.role }]));
pub.passkey = { demo: { publicKeyHex: dep.passkey.demo.publicKeyHex, label: dep.passkey.demo.label, credentialId: dep.passkey.demo.credentialId } };
fs.mkdirSync(path.join(root, 'web/src/lib'), { recursive: true });
fs.writeFileSync(path.join(root, 'web/src/lib/testnet-deployments.json'), JSON.stringify(pub, null, 2));
const env = [
  'NEXT_PUBLIC_STELLAR_NETWORK=testnet',
  `NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE="${dep.networkPassphrase}"`,
  `NEXT_PUBLIC_STELLAR_RPC_URL=${dep.rpcUrl}`,
  `NEXT_PUBLIC_STELLAR_HORIZON_URL=${dep.horizonUrl}`,
  `SMART_ACCOUNT_ID=${dep.contracts.smartAccount}`,
  `POLICY_SIGNER_ID=${dep.contracts.policySigner}`,
  `PRICE_GUARD_ID=${dep.contracts.priceGuard}`,
  `X402_ESCROW_ID=${dep.contracts.x402Escrow}`,
  `USDC_SAC_ID=${dep.tokens.USDC.contractId}`,
  `EURC_SAC_ID=${dep.tokens.EURC.contractId}`,
  `STELLAR_OWNER_PUBLIC=${dep.accounts.owner.publicKey}`,
  `STELLAR_OWNER_SECRET=${dep.accounts.owner.secretKey}`,
  `STELLAR_MERCHANT_PUBLIC=${dep.accounts.merchant.publicKey}`,
  `STELLAR_MERCHANT_SECRET=${dep.accounts.merchant.secretKey}`,
  `STELLAR_SUPPLIER_PUBLIC=${dep.accounts.supplier.publicKey}`,
  `STELLAR_SUPPLIER_SECRET=${dep.accounts.supplier.secretKey}`,
  `DEMO_PASSKEY_PRIVATE_D=${dep.passkey.demo.d}`,
  `DEMO_PASSKEY_X=${dep.passkey.demo.x}`,
  `DEMO_PASSKEY_Y=${dep.passkey.demo.y}`,
  `X402_FACILITATOR_PUBLIC=${dep.x402.facilitatorAddress}`,
  `X402_FACILITATOR_SECRET=${e.DEPLOYER_SECRET}`,
  `X402_PAYER_PUBLIC=${dep.x402.payerAddress}`,
  `X402_PAYER_SECRET=${e.X402_PAYER_SECRET}`,
  'X402_PAYER_ORIGIN=http://localhost:3000',
  'CHAIN_MODE=onchain',
  '',
].join('\n');
fs.writeFileSync(path.join(root, 'web/.env.local'), env);
console.log('  ✓ deployments/testnet.json');
console.log('  ✓ web/src/lib/testnet-deployments.json');
console.log('  ✓ web/.env.local');
NODE

printf "\n\033[1;32m✅ OrbitalPay deployed to Stellar Testnet\033[0m\n"
printf "SmartAccount  %s\nPolicySigner  %s\nPriceGuard    %s\nX402Escrow    %s\n" "$SMART_ID" "$POLICY_ID" "$PRICE_ID" "$ESCROW_ID"
printf "\nNext: npm install && npm run dev  (then open http://localhost:3000)\n"
