# Puts the backend in the token's audience, the backend rejects tokens without it
resource "keycloak_openid_client_scope" "be_audience" {
  realm_id                            = keycloak_realm.pebbenote.id
  name                                = "pebbenote-be-audience"
  include_in_token_scope              = false
  include_in_openid_provider_metadata = false
}

resource "keycloak_openid_audience_protocol_mapper" "be_audience" {
  realm_id                 = keycloak_realm.pebbenote.id
  client_scope_id          = keycloak_openid_client_scope.be_audience.id
  name                     = "pebbenote-be-audience"
  included_custom_audience = "pebbenote-be"
  add_to_id_token          = false
  add_to_access_token      = true
}
