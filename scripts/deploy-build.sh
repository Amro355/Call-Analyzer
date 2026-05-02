#!/usr/bin/env bash
# Callyzer — Production Build Script
# Builds the API server and Dashboard and assembles them into deploy-dist/.
# Run from the project root.
#
# Output layout:
#   deploy-dist/
#     api-server/       — Self-contained Node.js server (run: node dist/index.mjs)
#       dist/           — Built server code
#       node_modules/   — All resolved deps (no install needed on the server)
#       package.json
#     dashboard/        — Static files served directly by Nginx
#     deploy/           — Nginx + systemd config templates (copy to server)
#     .env.example      — Environment variable template

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

OUT="$ROOT/deploy-dist"

echo "==> Cleaning previous build..."
rm -rf "$OUT"
mkdir -p "$OUT/deploy"

echo "==> Installing dependencies..."
pnpm install --frozen-lockfile

echo "==> Building API server..."
pnpm --filter @workspace/api-server run build

echo "==> Packaging API server (resolving workspace/catalog deps)..."
# pnpm deploy --legacy installs fully resolved node_modules (no workspace:* / catalog:).
# We then replace the monorepo package.json with a minimal deployment-safe one that
# has no dependency entries (they're already in node_modules) and only the start script.
pnpm deploy --legacy --filter @workspace/api-server --prod "$OUT/api-server"

# Write a clean, deployment-safe package.json — no workspace:* or catalog: refs.
node -e "
const fs = require('fs');
const src = JSON.parse(fs.readFileSync('artifacts/api-server/package.json', 'utf8'));
const clean = {
  name: src.name,
  version: src.version,
  private: true,
  type: src.type,
  scripts: { start: src.scripts.start },
};
fs.writeFileSync('$OUT/api-server/package.json', JSON.stringify(clean, null, 2) + '\n');
console.log('Wrote clean package.json');
"

echo "==> Building Dashboard..."
BASE_PATH="/" pnpm --filter @workspace/callyzer-dashboard run build

echo "==> Assembling deploy-dist/..."

# Dashboard — static files for Nginx
mkdir -p "$OUT/dashboard"
cp -r artifacts/callyzer-dashboard/dist/public/. "$OUT/dashboard/"

# Deploy config templates
cp deploy/nginx.conf "$OUT/deploy/nginx.conf"
cp deploy/callyzer-api.service "$OUT/deploy/callyzer-api.service"
cp deploy/.env.example "$OUT/.env.example"

echo ""
echo "Build complete. Output: deploy-dist/"
echo ""
echo "  deploy-dist/api-server/   — Self-contained Node.js server (with node_modules)"
echo "  deploy-dist/dashboard/    — Static dashboard files for Nginx"
echo "  deploy-dist/deploy/       — Nginx + systemd config templates"
echo "  deploy-dist/.env.example  — Environment variable template"
echo ""
echo "Follow DEPLOY.md for step-by-step server setup."
