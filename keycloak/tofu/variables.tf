variable "web_urls" {
  description = "Origins the pebbenote-web client (the web frontend) is served from, e.g. http://localhost:5173"
  type        = list(string)
}

variable "smtp" {
  description = "How the realm's emails look, the server, login and addresses are the smtp_* variables"
  type = object({
    allow_utf8            = optional(bool, true)
    from_display_name     = optional(string)
    reply_to_display_name = optional(string)
  })
}

# Kept out of the repo: TF_VAR_<name> in keycloak/.env.<env>, which
# keycloak/tofu.sh loads
variable "smtp_host" {
  description = "SMTP server, TF_VAR_smtp_host in keycloak/.env.<env>"
  type        = string
}

variable "smtp_port" {
  description = "SMTP port, TF_VAR_smtp_port in keycloak/.env.<env>"
  type        = string
  default     = "587"
}

variable "smtp_ssl" {
  description = "Connect to the SMTP server over SSL, TF_VAR_smtp_ssl in keycloak/.env.<env>"
  type        = bool
  default     = false
}

variable "smtp_starttls" {
  description = "Upgrade the SMTP connection with STARTTLS, TF_VAR_smtp_starttls in keycloak/.env.<env>"
  type        = bool
  default     = true
}

variable "smtp_username" {
  description = "SMTP login, TF_VAR_smtp_username in keycloak/.env.<env>"
  type        = string
}

variable "smtp_from" {
  description = "Sender address of the realm's emails, TF_VAR_smtp_from in keycloak/.env.<env>"
  type        = string
}

variable "smtp_reply_to" {
  description = "Reply-To address of the realm's emails, TF_VAR_smtp_reply_to in keycloak/.env.<env>, none when empty"
  type        = string
  default     = null
}

variable "smtp_password" {
  description = "Password of the realm's SMTP login, TF_VAR_smtp_password in keycloak/.env.<env> (keycloak/tofu.sh passes it)"
  type        = string
  sensitive   = true
  ephemeral   = true
}

variable "smtp_password_version" {
  description = "Bump it to send a changed smtp_password to Keycloak, the password itself is write-only and never compared"
  type        = string
  default     = "1"
}
