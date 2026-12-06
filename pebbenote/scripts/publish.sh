#!/bin/bash
# Publishes a release of the watchapp to the Rebble appstore, with the
# screenshots in pebbenote/screenshots/ replacing the store's current ones.
#
# The release goes live right away: pebble publish always sets it published.
# Bump the version in package.json first, the store rejects a repeated one.
#
# Needs: `pebble login` (or PEBBLE_FIREBASE_ID_TOKEN, as in CI) and
# pebble-tool. Builds the prod variant, which also needs the Pebble SDK and
# `npm install` in pebbenote/, unless PEBBENOTE_PBW names an already built one
# (CI builds in a job without the store secret and only publishes here).
#
# Usage: pebbenote/scripts/publish.sh "<release notes>" [pebble publish args...]

set -euo pipefail

if [ $# -lt 1 ] || [ -z "$1" ]; then
  echo "Usage: $0 \"<release notes>\" [pebble publish args...]" >&2
  exit 1
fi
notes=$1
shift

APP_DIR=$(cd "$(dirname "$0")/.." && pwd)
cd "$APP_DIR"

pbw=${PEBBENOTE_PBW:-build/pebbenote.pbw}
if [ -z "${PEBBENOTE_PBW:-}" ]; then
  npm run build:prod
fi

shopt -s nullglob
screenshots=(screenshots/*.png)
if [ ${#screenshots[@]} -eq 0 ]; then
  echo "No screenshots in $APP_DIR/screenshots, run scripts/screenshots.sh" >&2
  exit 1
fi

pebble publish \
  --pbw "$pbw" \
  --non-interactive \
  --no-gif-all-platforms \
  --screenshots "${screenshots[@]}" \
  --replace-screenshots \
  --release-notes "$notes" \
  "$@"
