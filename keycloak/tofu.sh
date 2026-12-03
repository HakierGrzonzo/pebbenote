#!/bin/bash
# Runs OpenTofu on the Keycloak realm config in keycloak/tofu, for the given
# environment: its own workspace (local state) and <env>.tfvars.
#
# The defaults are for the local Keycloak from docker-compose.yml. For another
# one set KEYCLOAK_URL, KC_ADMIN and KC_ADMIN_PASSWORD.
#
# Usage: keycloak/tofu.sh <dev|prod> <tofu command> [args...]
#   keycloak/tofu.sh dev apply
#   KEYCLOAK_URL=https://auth.example.com KC_ADMIN=... KC_ADMIN_PASSWORD=... \
#     keycloak/tofu.sh prod plan

set -euo pipefail

ENV="${1:?usage: $0 <dev|prod> <tofu command> [args...]}"
COMMAND="${2:?usage: $0 <dev|prod> <tofu command> [args...]}"
shift 2

DIR="$(dirname "${BASH_SOURCE[0]}")/tofu"
if [ ! -f "$DIR/$ENV.tfvars" ]; then
  echo "No $DIR/$ENV.tfvars" >&2
  exit 1
fi

export KEYCLOAK_URL="${KEYCLOAK_URL:-http://localhost:8080}"
export KEYCLOAK_CLIENT_ID=admin-cli
export KEYCLOAK_USER="${KC_ADMIN:-admin}"
export KEYCLOAK_PASSWORD="${KC_ADMIN_PASSWORD:-admin}"

tofu() { command tofu -chdir="$DIR" "$@"; }

if [ ! -d "$DIR/.terraform" ]; then
  tofu init -input=false >&2
fi
tofu workspace select -or-create "$ENV" >/dev/null

case "$COMMAND" in
  plan | apply | destroy | import | refresh)
    tofu "$COMMAND" -var-file="$ENV.tfvars" "$@"
    ;;
  *)
    tofu "$COMMAND" "$@"
    ;;
esac
