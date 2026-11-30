#!/usr/bin/env bash
# Owner-side staging preflight. Validates shape only; never prints secret values.
set -euo pipefail

fail=0
placeholder_re='(placeholder|example|changeme|replace|dummy|your[_-]?key|not[_-]?real|test[_-]?secret)'

printf 'Farzad AI Studio — owner staging preflight\n\n'

for name in SUPABASE_URL SUPABASE_ANON_KEY SUPABASE_SERVICE_ROLE_KEY OPENAI_API_KEY FAL_KEY; do
  value="${!name:-}"
  if [[ -z "$value" ]]; then
    printf '[MISSING] %s\n' "$name"; fail=1; continue
  fi
  if [[ "$value" =~ $placeholder_re ]]; then
    printf '[INVALID] %s appears to be a placeholder value\n' "$name"; fail=1; continue
  fi
  if [[ ${#value} -lt 24 ]]; then
    printf '[INVALID] %s is too short to be a real credential/config value\n' "$name"; fail=1; continue
  fi
  printf '[OK] %s present (value hidden)\n' "$name"
done

url="${SUPABASE_URL:-}"
if [[ -n "$url" ]]; then
  if [[ "$url" =~ ^https://[A-Za-z0-9.-]+\.supabase\.co$ ]]; then
    printf '[OK] SUPABASE_URL uses HTTPS Supabase project host\n'
  else
    printf '[INVALID] SUPABASE_URL must be an HTTPS Supabase project URL (value hidden)\n'; fail=1
  fi
fi

# Current project code expects legacy JWT Supabase keys. Decode payload only locally
# and validate roles; never print tokens or payloads.
for spec in 'SUPABASE_ANON_KEY:anon' 'SUPABASE_SERVICE_ROLE_KEY:service_role'; do
  name="${spec%%:*}"; expected="${spec##*:}"; token="${!name:-}"
  [[ -z "$token" ]] && continue
  if ! python3 - "$token" "$expected" <<'PY'
import sys,base64,json
s,expected=sys.argv[1:]
parts=s.split('.')
if len(parts)!=3: raise SystemExit(1)
try:
 payload=json.loads(base64.urlsafe_b64decode(parts[1]+'='*(-len(parts[1])%4)))
except Exception: raise SystemExit(1)
if payload.get('role') != expected: raise SystemExit(1)
PY
  then
    printf '[INVALID] %s is not a JWT with the expected role (%s)\n' "$name" "$expected"; fail=1
  else
    printf '[OK] %s JWT role matches expected (%s)\n' "$name" "$expected"
  fi
done

flags=(STUDIO_GENERATION_ENABLED STUDIO_VIDEO_GENERATION_ENABLED STUDIO_IMAGE_TO_VIDEO_ENABLED)
for name in "${flags[@]}"; do
  if [[ "${!name:-false}" == "true" ]]; then
    printf '[BLOCKED] %s=true — keep generation disabled during staging preflight\n' "$name"; fail=1
  else
    printf '[OK] %s is not enabled\n' "$name"
  fi
done

if [[ -f netlify.toml && -d netlify/functions && -f verify-local.sh && -f check-live-staging.sh ]]; then
  printf '[OK] Netlify configuration and verification scripts found\n'
else
  printf '[MISSING] Required deployment or verification files\n'; fail=1
fi

if [[ "$fail" -ne 0 ]]; then
  printf '\nOWNER PREFLIGHT FAILED: fix items above. No deployment or provider calls were made.\n'
  exit 1
fi
printf '\nOWNER PREFLIGHT PASSED (shape checks only; credentials not authenticated).\n'
