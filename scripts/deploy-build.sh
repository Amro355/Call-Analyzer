#!/usr/bin/env bash
# Callyzer — Production Build Script
# Builds the API server and Dashboard and assembles them into deploy-dist/.
# Run from the project root.
#
# Output layout:
#   deploy-dist/
#     api-server/       — Node.js server (run: node --enable-source-maps dist/index.mjs)
#       dist/
#       package.json
#     dashboard/        — Static files served by Nginx
#     deploy/           — Nginx + systemd config templates
#     .env.example      — Environment variable template

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

OUT="$ROOT/deploy-dist"

echo "==> Cleaning previous build..."
rm -rf "$OUT"
mkdir -p "$OUT/api-server" "$OUT/dashboard" "$OUT/deploy"

echo "==> Installing dependencies..."
pnpm install --frozen-lockfile

echo "==> Building API server..."
pnpm --filter @workspace/api-server run build

echo "==> Building Dashboard..."
BASE_PATH="/" pnpm --filter @workspace/callyzer-dashboard run build

echo "==> Assembling deploy-dist/..."

# API server — copy built dist + package.json (deps installed on server via npm install)
cp -r artifacts/api-server/dist/ "$OUT/api-server/dist/"
cp artifacts/api-server/package.json "$OUT/api-server/package.json"

# Dashboard — static files for Nginx
cp -r artifacts/callyzer-dashboard/dist/public/. "$OUT/dashboard/"

# Deploy config templates
cp deploy/nginx.conf "$OUT/deploy/nginx.conf"
cp deploy/callyzer-api.service "$OUT/deploy/callyzer-api.service"
cp deploy/.env.example "$OUT/.env.example"

echo ""
echo "Build complete. Output: deploy-dist/"
echo ""
echo "  deploy-dist/api-server/   — Node.js API server"
echo "  deploy-dist/dashboard/    — Static dashboard files for Nginx"
echo "  deploy-dist/deploy/       — Nginx + systemd config templates"
echo "  deploy-dist/.env.example  — Environment variable template"
echo ""
echo "Follow DEPLOY.md for step-by-step server setup."
