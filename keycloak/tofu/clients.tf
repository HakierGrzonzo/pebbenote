# The watchapp signs in with the device grant and keeps an offline token
resource "keycloak_openid_client" "watch" {
  realm_id    = keycloak_realm.pebbenote.id
  client_id   = "pebbenote-watch"
  access_type = "PUBLIC"

  standard_flow_enabled                     = false
  direct_access_grants_enabled              = false
  oauth2_device_authorization_grant_enabled = true
  backchannel_logout_session_required       = false
}

resource "keycloak_client_scope_assignments" "watch" {
  realm_id        = keycloak_realm.pebbenote.id
  client_id       = keycloak_openid_client.watch.id
  default_scopes  = [keycloak_openid_client_scope.be_audience.name]
  optional_scopes = ["offline_access"]
}

# The web frontend, authorization code flow with PKCE
resource "keycloak_openid_client" "web" {
  realm_id    = keycloak_realm.pebbenote.id
  client_id   = "pebbenote-web"
  access_type = "PUBLIC"
  # The account console's link back to the app shows it
  name = "PebbeNote"

  standard_flow_enabled        = true
  implicit_flow_enabled        = false
  direct_access_grants_enabled = false
  pkce_code_challenge_method   = "S256"

  # The root is where the account console's link back to the app leads
  valid_redirect_uris             = flatten([for url in var.web_urls : ["${url}/auth/callback", "${url}/"]])
  valid_post_logout_redirect_uris = [for url in var.web_urls : "${url}/signed-out"]
  web_origins                     = var.web_urls

  backchannel_logout_session_required = false
}

resource "keycloak_client_scope_assignments" "web" {
  realm_id        = keycloak_realm.pebbenote.id
  client_id       = keycloak_openid_client.web.id
  default_scopes  = [keycloak_openid_client_scope.be_audience.name]
  optional_scopes = []
}

# Keycloak's own account console, where users edit their profile. The realm
# has none of Keycloak's default client scopes, so its mappers are below.
data "keycloak_openid_client" "account_console" {
  realm_id  = keycloak_realm.pebbenote.id
  client_id = "account-console"
}

# The account API checks the token's roles for the "account" client, the
# console's "audience resolve" mapper also needs them for the audience
resource "keycloak_generic_protocol_mapper" "account_console_client_roles" {
  realm_id        = keycloak_realm.pebbenote.id
  client_id       = data.keycloak_openid_client.account_console.id
  name            = "client roles"
  protocol        = "openid-connect"
  protocol_mapper = "oidc-usermodel-client-role-mapper"
  config = {
    "claim.name"                = "resource_access.$${client_id}.roles"
    "jsonType.label"            = "String"
    "multivalued"               = "true"
    "access.token.claim"        = "true"
    "id.token.claim"            = "false"
    "userinfo.token.claim"      = "false"
    "introspection.token.claim" = "true"
  }
}

# The clients don't get the "basic" scope, so the sub claim, which the backend
# and the account API identify users by, has its own mapper on each
resource "keycloak_generic_protocol_mapper" "sub" {
  for_each = {
    watch           = keycloak_openid_client.watch.id
    web             = keycloak_openid_client.web.id
    account_console = data.keycloak_openid_client.account_console.id
  }

  realm_id        = keycloak_realm.pebbenote.id
  client_id       = each.value
  name            = "sub"
  protocol        = "openid-connect"
  protocol_mapper = "oidc-sub-mapper"
  config = {
    "access.token.claim"        = "true"
    "introspection.token.claim" = "true"
  }
}

# The web frontend shows who is signed in from the ID token. The backend
# shows the owner of a note who joined it, from the access token.
resource "keycloak_openid_user_attribute_protocol_mapper" "web_username" {
  realm_id                   = keycloak_realm.pebbenote.id
  client_id                  = keycloak_openid_client.web.id
  name                       = "username"
  user_attribute             = "username"
  claim_name                 = "preferred_username"
  claim_value_type           = "String"
  add_to_id_token            = true
  add_to_access_token        = true
  add_to_userinfo            = false
  add_to_token_introspection = false
}
