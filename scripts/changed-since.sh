#!/bin/bash
# Tells whether a part of the repo changed since a release, ignoring version
# bumps, so a release only publishes the parts with real changes.
#
# Exits 0 when <dir> changed between <prev-ref> and HEAD (or <prev-ref> doesn't
# exist), 1 when it didn't. Lines setting "version" in the manifests
# (pyproject.toml, package.json, package-lock.json) don't count.
#
# Usage: scripts/changed-since.sh <prev-ref> <dir>

set -euo pipefail

if [ $# -ne 2 ]; then
  echo "Usage: $0 <prev-ref> <dir>" >&2
  exit 2
fi
prev=$1
dir=$2

if ! git rev-parse --verify --quiet "$prev^{commit}" >/dev/null; then
  echo "$prev not found, treating $dir as changed" >&2
  exit 0
fi

manifests=(":(glob)$dir/**/pyproject.toml" ":(glob)$dir/**/package.json" ":(glob)$dir/**/package-lock.json")
excluded=("${manifests[@]/#:(glob)/:(exclude,glob)}")

manifest_changes=$(git diff --unified=0 "$prev" HEAD -- "${manifests[@]}" |
  grep -E '^[+-]' |
  grep -vE '^(\+\+\+|---) ' |
  grep -vE '^[+-][[:space:]]*"?version"?[[:space:]]*[:=]' || true)

if [ -n "$manifest_changes" ] || ! git diff --quiet "$prev" HEAD -- "$dir" "${excluded[@]}"; then
  echo "$dir changed since $prev" >&2
  exit 0
fi
echo "$dir unchanged since $prev" >&2
exit 1
