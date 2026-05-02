#!/usr/bin/env bash
# Callyzer — Production Build Script
# Builds the API server and Dashboard for deployment on Ubuntu.
# Run from the project root.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

echo "==> Installing dependencies..."
pnpm install --frozen-lockfile

echo "==> Building API server..."
pnpm --filter @workspace/api-server run build

echo "==> Building Dashboard..."
BASE_PATH="/" pnpm --filter @workspace/callyzer-dashboard run build

echo ""
echo "Build complete."
echo "  API server dist  : artifacts/api-server/dist/"
echo "  Dashboard dist   : artifacts/callyzer-dashboard/dist/public/"
echo ""
echo "Copy deploy/ config files to your Ubuntu server and follow DEPLOY.md."
