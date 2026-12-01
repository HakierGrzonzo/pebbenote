#!/bin/bash
# Adds the "pebbenote-web" client of the web frontend to an existing realm, as
# defined in pebbenote-realm.json. Keycloak only imports that file when the
# realm doesn't exist yet. A client that is already there is left as it is.
#
# The defaults are for the local Keycloak from docker-compose.yml. For another
# one set KEYCLOAK_URL, KC_ADMIN and KC_ADMIN_PASSWORD.
#
# Usage: keycloak/add-web-client.sh

set -euo pipefail

KEYCLOAK_URL="${KEYCLOAK_URL:-http://localhost:8080}"
REALM="${REALM:-pebbenote}"
CLIENT_ID="pebbenote-web"
KC_ADMIN="${KC_ADMIN:-admin}"
KC_ADMIN_PASSWORD="${KC_ADMIN_PASSWORD:-admin}"

ADMIN_API="$KEYCLOAK_URL/admin/realms/$REALM"
REALM_FILE="$(dirname "${BASH_SOURCE[0]}")/pebbenote-realm.json"

client=$(jq -e --arg id "$CLIENT_ID" \
  '.clients[] | select(.clientId == $id)' "$REALM_FILE")

admin_token=$(
  curl -sSf "$KEYCLOAK_URL/realms/master/protocol/openid-connect/token" \
    -d grant_type=password -d client_id=admin-cli \
    --data-urlencode "username=$KC_ADMIN" \
    --data-urlencode "password=$KC_ADMIN_PASSWORD" |
    jq -r .access_token
)

admin() {
  curl -sSf -H "Authorization: Bearer $admin_token" \
    -H "Content-Type: application/json" "$@"
}

clients=$(admin "$ADMIN_API/clients" -G --data-urlencode "clientId=$CLIENT_ID")
if [ "$(jq length <<<"$clients")" -ne 0 ]; then
  echo "Client $CLIENT_ID already exists, nothing changed" >&2
  exit 0
fi

admin -X POST "$ADMIN_API/clients" -d @- <<<"$client"
echo "Created client $CLIENT_ID" >&2
