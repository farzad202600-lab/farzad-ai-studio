#!/usr/bin/env bash
set -euo pipefail

BASE_URL="${1:-${STAGING_URL:-}}"
if [[ -z "$BASE_URL" ]]; then
  echo "Usage: $0 https://your-staging-site.netlify.app" >&2
  echo "Or set STAGING_URL. This script makes read-only HTTP checks only." >&2
  exit 2
fi
if [[ "$BASE_URL" != https://* ]]; then
  echo "Refusing non-HTTPS URL. Use your deployed HTTPS staging URL." >&2
  exit 2
fi
# Reject embedded credentials, query strings and fragments to avoid accidentally
# leaking secrets into logs or checking a misleading URL.
python3 - "$BASE_URL" <<'PY'
import sys
from urllib.parse import urlparse
u=urlparse(sys.argv[1])
if not u.hostname or u.username or u.password or u.query or u.fragment:
    raise SystemExit('URL must be a clean HTTPS origin/path without credentials, query, or fragment')
if u.scheme != 'https':
    raise SystemExit('HTTPS is required')
PY
BASE_URL="${BASE_URL%/}"
TMP_HEADERS="$(mktemp)"
TMP_BODY="$(mktemp)"
trap 'rm -f "$TMP_HEADERS" "$TMP_BODY"' EXIT

CURL_COMMON=(--silent --show-error --location --max-time 20 --proto '=https' --proto-redir '=https')

printf '[1/4] Checking staging home page and final HTTPS response...\n'
HOME_CODE="$(curl "${CURL_COMMON[@]}" --output /dev/null --write-out '%{http_code}' "$BASE_URL/")"
[[ "$HOME_CODE" == 200 ]] || { echo "Home page returned HTTP $HOME_CODE" >&2; exit 1; }

printf '[2/4] Checking health endpoint...\n'
HEALTH_CODE="$(curl "${CURL_COMMON[@]}" --dump-header "$TMP_HEADERS" --output "$TMP_BODY" --write-out '%{http_code}' "$BASE_URL/.netlify/functions/health")"
[[ "$HEALTH_CODE" == 200 ]] || { echo "Health endpoint returned HTTP $HEALTH_CODE" >&2; cat "$TMP_BODY"; exit 1; }
python3 - "$TMP_BODY" <<'PY'
import json, sys
try:
    with open(sys.argv[1], encoding='utf-8') as f:
        data=json.load(f)
except Exception as e:
    raise SystemExit(f'Health response is not valid JSON: {e}')
if data.get('ok') is not True or data.get('service') != 'farzad-ai-studio':
    raise SystemExit('Health response did not identify a healthy Farzad AI Studio service')
print('Health JSON: OK')
print('OpenAI configured flag:', bool(data.get('openaiConfigured', data.get('configured'))))
print('Fal configured flag:', bool(data.get('falConfigured')))
print('Supabase configured flag:', bool(data.get('supabaseConfigured')))
flags=('generationEnabled', 'videoGenerationEnabled', 'imageToVideoEnabled')
for flag in flags:
    print(f'{flag}: {bool(data.get(flag))}')
if any(data.get(flag) is True for flag in flags):
    raise SystemExit('Safety check failed: one or more generation features are enabled. Keep staging generation disabled until approved.')
PY

printf '[3/4] Checking basic security response headers on final health response...\n'
python3 - "$TMP_HEADERS" <<'PY'
import sys
raw=open(sys.argv[1], encoding='latin1').read()
# curl may capture multiple redirect responses. Only check the last HTTP response block.
blocks=[b for b in raw.split('\r\n\r\n') if b.strip()]
last=blocks[-1].lower() if blocks else ''
checks=['x-content-type-options: nosniff','x-frame-options: deny','cache-control: no-store']
missing=[h for h in checks if h not in last]
if missing:
    print('Missing headers on final response: '+', '.join(missing))
    raise SystemExit(1)
print('Security headers: OK')
PY

printf '[4/4] Confirming this check remains read-only...\n'
echo 'No auth, database, image/video generation, credit, or provider requests were made.'
printf '\nSTAGING SMOKE CHECK PASSED (read-only; no provider calls, no credits spent).\n'
