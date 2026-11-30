#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"

printf '\n=== Farzad AI Studio: Safe Staging Deploy (Phase 72) ===\n'
printf 'This script only prepares a draft/staging deploy. It will NOT publish to production.\n\n'

if [[ ! -x ./verify-local.sh ]]; then
  echo 'ERROR: verify-local.sh missing or not executable.' >&2
  exit 1
fi

echo '[1/3] Running local verification...'
./verify-local.sh

echo '\n[2/3] Checking Netlify CLI...'
if ! command -v netlify >/dev/null 2>&1; then
  echo 'BLOCKED: Netlify CLI is not installed.'
  echo 'Install it on your computer using the official Netlify CLI instructions, then run: netlify login'
  echo 'After linking this folder to the staging site, rerun this script.'
  exit 2
fi

if ! netlify status >/dev/null 2>&1; then
  echo 'BLOCKED: Netlify CLI login is missing or expired. Run: netlify login'
  exit 2
fi

echo '\n[3/3] Confirm draft deploy'
cat <<'NOTICE'
Before proceeding, ensure:
 - this folder is linked to the intended STAGING Netlify site (not production)
 - secrets are configured in Netlify UI and not stored in this folder
 - production generation flags remain disabled for staging until live checks pass
NOTICE
read -r -p 'Type STAGING to run a draft deploy (not production): ' confirmation
if [[ "$confirmation" != 'STAGING' ]]; then
  echo 'Cancelled safely. No deploy was run.'
  exit 0
fi

netlify deploy --build
