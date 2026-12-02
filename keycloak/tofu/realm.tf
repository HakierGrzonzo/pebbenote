resource "keycloak_realm" "pebbenote" {
  realm   = "pebbenote"
  enabled = true

  default_signature_algorithm = "RS256"
  access_token_lifespan       = "10m"
  revoke_refresh_token        = true
  # The watch keeps an offline token, signed out after 30 days unused
  refresh_token_max_reuse              = 0
  offline_session_idle_timeout         = "720h"
  offline_session_max_lifespan_enabled = false

  registration_allowed           = true
  registration_email_as_username = false
  login_with_email_allowed       = true
  duplicate_emails_allowed       = false
  reset_password_allowed         = false
  verify_email                   = false
  password_policy                = "length(8)"

  web_authn_passwordless_policy {
    passwordless_passkeys_enabled = true
    user_verification_requirement = "required"
    # discoverable_credential replaces it from Keycloak 26.7 on
    require_resident_key = "Yes"
  }
}
