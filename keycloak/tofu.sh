#!/bin/bash
# Runs OpenTofu on the Keycloak realm config in keycloak/tofu, for the given
# environment: its own workspace (local state) and <env>.tfvars.
#
# Settings and secrets come from keycloak/.env.<env> (see
# keycloak/.env.prod.example): KEYCLOAK_URL, KC_ADMIN and KC_ADMIN_PASSWORD,
# which default to the local Keycloak from docker-compose.yml, and TF_VAR_*
# values of the variables kept out of the repo (the SMTP login and addresses).
#
# Usage: keycloak/tofu.sh <dev|prod> <tofu command> [args...]
#   keycloak/tofu.sh dev apply
#   keycloak/tofu.sh prod plan

set -euo pipefail

ENV="${1:?usage: $0 <dev|prod> <tofu command> [args...]}"
COMMAND="${2:?usage: $0 <dev|prod> <tofu command> [args...]}"
shift 2

KEYCLOAK_DIR="$(dirname "${BASH_SOURCE[0]}")"
DIR="$KEYCLOAK_DIR/tofu"
ENV_FILE="$KEYCLOAK_DIR/.env.$ENV"
if [ ! -f "$DIR/$ENV.tfvars" ]; then
  echo "No $DIR/$ENV.tfvars" >&2
  exit 1
fi

if [ -f "$ENV_FILE" ]; then
  set -a
  # shellcheck source=/dev/null
  . "$ENV_FILE"
  set +a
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
