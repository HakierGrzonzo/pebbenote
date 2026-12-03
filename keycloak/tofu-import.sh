#!/bin/bash
# Puts a realm that already exists, like one imported from the old
# pebbenote-realm.json, into the OpenTofu state of the given environment, so
# that keycloak/tofu.sh changes it in place instead of creating it. Run it once
# per environment, then check keycloak/tofu.sh <env> plan.
#
# Same keycloak/.env.<env> file as keycloak/tofu.sh.
#
# Usage: keycloak/tofu-import.sh <dev|prod>

set -euo pipefail

ENV="${1:?usage: $0 <dev|prod>}"

ENV_FILE="$(dirname "${BASH_SOURCE[0]}")/.env.$ENV"
if [ -f "$ENV_FILE" ]; then
  set -a
  # shellcheck source=/dev/null
  . "$ENV_FILE"
  set +a
fi

KEYCLOAK_URL="${KEYCLOAK_URL:-http://localhost:8080}"
REALM=pebbenote
KC_ADMIN="${KC_ADMIN:-admin}"
KC_ADMIN_PASSWORD="${KC_ADMIN_PASSWORD:-admin}"

ADMIN_API="$KEYCLOAK_URL/admin/realms/$REALM"
TOFU="$(dirname "${BASH_SOURCE[0]}")/tofu.sh"

admin_token=$(
  curl -sSf "$KEYCLOAK_URL/realms/master/protocol/openid-connect/token" \
    -d grant_type=password -d client_id=admin-cli \
    --data-urlencode "username=$KC_ADMIN" \
    --data-urlencode "password=$KC_ADMIN_PASSWORD" |
    jq -r .access_token
)

admin() {
  curl -sSf -H "Authorization: Bearer $admin_token" "$@"
}

# Imports an address unless the state already has it
import() {
  if "$TOFU" "$ENV" state show "$1" >/dev/null 2>&1; then
    echo "$1 is already in the state" >&2
  else
    "$TOFU" "$ENV" import -input=false "$1" "$2"
  fi
}

# Prints the id of the item with the given value of a field, or nothing
id_of() {
  jq -r --arg field "$1" --arg value "$2" \
    '.[] | select(.[$field] == $value) | .id'
}

client_id() {
  admin "$ADMIN_API/clients" -G --data-urlencode "clientId=$1" | id_of clientId "$1"
}

client_mapper_id() {
  admin "$ADMIN_API/clients/$1/protocol-mappers/models" | id_of name "$2"
}

import keycloak_realm.pebbenote "$REALM"

scope=$(admin "$ADMIN_API/client-scopes" | id_of name pebbenote-be-audience)
if [ -n "$scope" ]; then
  import keycloak_openid_client_scope.be_audience "$REALM/$scope"
  mapper=$(admin "$ADMIN_API/client-scopes/$scope/protocol-mappers/models" |
    id_of name pebbenote-be-audience)
  [ -z "$mapper" ] ||
    import keycloak_openid_audience_protocol_mapper.be_audience \
      "$REALM/client-scope/$scope/$mapper"
fi

for client in watch web; do
  id=$(client_id "pebbenote-$client")
  [ -n "$id" ] || continue
  import "keycloak_openid_client.$client" "$REALM/$id"

  mapper=$(client_mapper_id "$id" sub)
  [ -z "$mapper" ] ||
    import "keycloak_generic_protocol_mapper.sub[\"$client\"]" "$REALM/client/$id/$mapper"
done

web=$(client_id pebbenote-web)
if [ -n "$web" ]; then
  mapper=$(client_mapper_id "$web" username)
  [ -z "$mapper" ] ||
    import keycloak_openid_user_attribute_protocol_mapper.web_username \
      "$REALM/client/$web/$mapper"
fi

echo "Imported, now check: $TOFU $ENV plan" >&2
