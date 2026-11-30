#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"
printf '\n=== Farzad AI Studio: Launch preflight ===\n'
./verify-local.sh
printf '\n[Account access tools]\n'
for cmd in git netlify supabase; do
  if command -v "$cmd" >/dev/null 2>&1; then
    printf 'OK: %s is installed\n' "$cmd"
  else
    printf 'MISSING: %s is not installed\n' "$cmd"
  fi
done
printf '\n[Local shell environment check — NOT the Netlify server environment]\n'
printf 'Local values cannot confirm Netlify settings; check them in Netlify dashboard.\n'
required=(SUPABASE_URL SUPABASE_ANON_KEY SUPABASE_SERVICE_ROLE_KEY STUDIO_GENERATION_ENABLED STUDIO_VIDEO_GENERATION_ENABLED STUDIO_IMAGE_TO_VIDEO_ENABLED)
missing=0
for name in "${required[@]}"; do
  if [[ -n "${!name:-}" ]]; then
    printf 'SET: %s\n' "$name"
  else
    printf 'MISSING: %s\n' "$name"
    missing=$((missing+1))
  fi
done
printf '\nSafety flags must be exactly false during staging:\n'
for name in STUDIO_GENERATION_ENABLED STUDIO_VIDEO_GENERATION_ENABLED STUDIO_IMAGE_TO_VIDEO_ENABLED; do
  if [[ "${!name:-}" == "false" ]]; then
    printf 'SAFE: %s=false\n' "$name"
  elif [[ -z "${!name:-}" ]]; then
    printf 'REVIEW: %s is unset (confirm Netlify default is fail-closed)\n' "$name"
  else
    printf 'WARNING: %s is not false; disable generation for staging\n' "$name"
  fi
done
printf '\nPreflight is local-only; it does not deploy, log in, run migrations, or contact providers.\n'
if (( missing > 0 )); then
  printf 'Environment presence check: %d required variable(s) missing in this shell. This is informational for local runs.\n' "$missing"
fi
