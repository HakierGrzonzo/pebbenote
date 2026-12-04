resource "keycloak_realm" "pebbenote" {
  realm   = "pebbenote"
  enabled = true

  # The sign-in pages' title and look, the theme is keycloak/themes/pebbenote,
  # mounted into the container by docker compose
  display_name = "PebbeNote"
  login_theme  = "pebbenote"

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
    discoverable_credential       = "required"
  }

  # Display names from smtp in <env>.tfvars, the server, login and addresses
  # from TF_VAR_smtp_* in keycloak/.env.<env>. Bump smtp_password_version
  # after changing the password
  smtp_server {
    host                  = var.smtp_host
    port                  = var.smtp_port
    ssl                   = var.smtp_ssl
    starttls              = var.smtp_starttls
    allow_utf8            = var.smtp.allow_utf8
    from                  = var.smtp_from
    from_display_name     = var.smtp.from_display_name
    reply_to              = var.smtp_reply_to
    reply_to_display_name = var.smtp.reply_to_display_name
    auth {
      username            = var.smtp_username
      password_wo         = var.smtp_password
      password_wo_version = var.smtp_password_version
    }
  }
}
