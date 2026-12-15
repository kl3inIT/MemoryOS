#!/usr/bin/env bash
# Usage: run-k6.sh <app-base-url> <accounts-file> <output-dir>
# Runs k6/load.js from the pinned official image and writes summary.json and raw.csv into <output-dir>.
# Tuning variables (STEP_HOLD, HOLD_MINUTES, SHARE_*, THINK_*_S, SEARCH_QUERIES, CHAT_QUESTION) pass through.
set -euo pipefail

K6_IMAGE="grafana/k6:2.4.0@sha256:d41bb79cd8de5a7ad619b53570e3712633e8bff0937010a5c6c57a4747e7a276"

if [ "$#" -ne 3 ]; then
  echo "usage: $0 <app-base-url> <accounts-file> <output-dir>" >&2
  exit 2
fi
base_url=$1
accounts=$(realpath "$2")
mkdir -p "$3"
out=$(realpath "$3")
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

[ -f "$accounts" ] || { echo "accounts file not found" >&2; exit 2; }
if [ "$(stat -c %a "$accounts")" != "600" ]; then
  echo "accounts file must have mode 0600" >&2
  exit 2
fi

env_args=()
for name in SMOKE STEP_HOLD HOLD_MINUTES SHARE_SEARCH SHARE_LIST SHARE_CHAT SHARE_SAVE THINK_MIN_S THINK_MAX_S SEARCH_QUERIES CHAT_QUESTION; do
  if [ -n "${!name:-}" ]; then env_args+=(-e "$name=${!name}"); fi
done

# The accounts file is mounted read-only and never copied into the output directory.
exec docker run --rm --user "$(id -u):$(id -g)" \
  -v "$here/k6:/scripts:ro" \
  -v "$accounts:/run/nfr/accounts.txt:ro" \
  -v "$out:/out" \
  "$K6_IMAGE" run \
  -e "BASE_URL=$base_url" -e ACCOUNTS_FILE=/run/nfr/accounts.txt "${env_args[@]}" \
  --summary-export /out/summary.json \
  --out csv=/out/raw.csv \
  /scripts/load.js
