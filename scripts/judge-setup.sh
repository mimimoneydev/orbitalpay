#!/usr/bin/env bash
# OrbitalPay — one command for judges.
#
#   npm run judge:setup
#
# Does, in order:
#   1. npm install (root + web workspace)
#   2. npm run deploy:testnet   (fresh contracts, demo USDC/EURC, live feeds, allowlist)
#   3. npm run build
#   4. npm run start            (serves http://localhost:3000)
#
# Requirements: Node 20+, Rust + wasm32v1-none target, stellar CLI v30+ on PATH.
# Everything is Testnet-only; no real funds are involved. Set FORCE_DEPLOY=1 to
# redeploy even if web/.env.local already exists.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

say() { printf "\n\033[1;35m▸ %s\033[0m\n" "$*"; }

say "1/4 Installing dependencies"
npm install --no-audit --no-fund

if [ -f web/.env.local ] && [ "${FORCE_DEPLOY:-0}" != "1" ]; then
  say "2/4 web/.env.local already present — skipping deploy (set FORCE_DEPLOY=1 to redeploy)"
else
  say "2/4 Deploying contracts + demo liquidity to Stellar Testnet"
  npm run deploy:testnet
fi

say "3/4 Building the web app"
npm run build

say "4/4 Starting OrbitalPay on http://localhost:3000"
exec npm run start
