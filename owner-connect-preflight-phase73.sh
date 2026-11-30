#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"

printf '\n=== Farzad AI Studio: Owner Connection Preflight (Phase 73) ===\n'
printf 'Read-only check. No deployment, database changes, or AI generation will run.\n\n'

if ! command -v netlify >/dev/null 2>&1; then
  echo 'BLOCKED: Netlify CLI is not installed.'
  echo 'Install Netlify CLI, then run: netlify login'
  exit 2
fi
if ! netlify status >/dev/null 2>&1; then
  echo 'BLOCKED: Netlify CLI is not authenticated. Run: netlify login'
  exit 2
fi

echo '[1/3] Netlify CLI authentication: OK'
# Keep the status output suppressed to avoid incidental account/site details.
if ! netlify env:list >/dev/null 2>&1; then
  echo 'BLOCKED: Cannot list site environment variable names. Confirm site linking and permissions.'
  exit 2
fi
echo '[2/3] Netlify environment listing: accessible'
# List command is only checked for accessibility; values are not displayed.
cat <<'GUIDE'
[3/3] Owner must now verify in Netlify UI (Site configuration > Environment variables):
Required names (do not paste values into chat or commit them):
 - SUPABASE_URL
 - SUPABASE_ANON_KEY
 - SUPABASE_SERVICE_ROLE_KEY
 - OPENAI_API_KEY
 - FAL_KEY
Safety flags (use these exact names from the server code) should remain disabled for staging until live checks are approved:
 - STUDIO_GENERATION_ENABLED=false
 - STUDIO_VIDEO_GENERATION_ENABLED=false
 - STUDIO_IMAGE_TO_VIDEO_ENABLED=false

No deploy was performed. Check the linked site is the intended STAGING site before proceeding.
GUIDE
