#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"

printf '\n[1/6] Running automated tests...\n'
node --test tests/*.test.mjs

printf '\n[2/6] Checking Netlify function syntax...\n'
for f in netlify/functions/*.mjs; do node --check "$f"; done
printf 'Netlify functions syntax: OK\n'

printf '\n[3/6] Checking inline JavaScript syntax...\n'
python3 - <<'PY'
import re, pathlib, subprocess, tempfile, sys
html = pathlib.Path('index.html').read_text(encoding='utf-8')
blocks = re.findall(r'<script(?:\s[^>]*)?>(.*?)</script>', html, re.S|re.I)
count = 0
for block in blocks:
    if not block.strip():
        continue
    count += 1
    with tempfile.NamedTemporaryFile('w', suffix='.js', encoding='utf-8') as f:
        f.write(block); f.flush()
        result = subprocess.run(['node', '--check', f.name], capture_output=True, text=True)
        if result.returncode:
            print(result.stderr, file=sys.stderr); sys.exit(result.returncode)
print(f'Inline scripts syntax: OK ({count} checked)')
PY

printf '\n[4/6] Checking exact migration sequence...\n'
python3 - <<'PY'
from pathlib import Path
expected = [
'202611190001_core_accounts_credits.sql',
'202611190002_admin_credit_grants.sql',
'202611190003_admin_reporting.sql',
'202611190004_generation_rate_limit.sql',
'202611190005_user_account_status.sql',
'202611190006_operation_reconciliation.sql',
'202611190007_admin_operation_reconciliation.sql',
'202611190008_admin_reconciliation_audit_view.sql',
'202611190009_fal_video_jobs.sql',
'202611190010_video_input_storage.sql',
'202611190011_generated_video_storage.sql',
'202611190012_user_media_library.sql',
]
actual = sorted(p.name for p in Path('supabase/migrations').glob('*.sql'))
if actual != expected:
    raise SystemExit('Migration list or sequence mismatch\nExpected: ' + '\n'.join(expected) + '\nActual: ' + '\n'.join(actual))
print('Exact 12-migration sequence: OK')
PY

printf '\n[5/6] Checking required project files...\n'
required=("index.html" "netlify.toml" "STAGING-LAUNCH-GUIDE-FA.md" "README-DEPLOY-FA.md" "netlify/functions/health.mjs" "netlify/functions/generate-image.mjs" "netlify/functions/generate-video.mjs" "netlify/functions/generate-image-to-video.mjs" "netlify/functions/video-status.mjs" "netlify/functions/account-balance.mjs" "netlify/functions/user-media-library.mjs" "check-live-staging.sh" "STAGING-SMOKE-TEST-FA.md")
for f in "${required[@]}"; do
  [[ -f "$f" ]] || { printf 'Missing required file: %s\n' "$f" >&2; exit 1; }
done
printf 'Required project files: OK (%s checked)\n' "${#required[@]}"

printf '\n[6/6] Checking read-only staging smoke script syntax...\n'
bash -n check-live-staging.sh
[[ -x check-live-staging.sh ]] || { echo 'Staging smoke script is not executable' >&2; exit 1; }
printf 'Staging smoke script: OK\n'

printf '\nLOCAL VALIDATION PASSED. This does not deploy or test live integrations.\n'
