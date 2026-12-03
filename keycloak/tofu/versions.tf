terraform {
  required_version = ">= 1.8"

  required_providers {
    keycloak = {
      source  = "keycloak/keycloak"
      version = "~> 5.0"
    }
  }
}

# Connection and admin login come from the environment (KEYCLOAK_URL,
# KEYCLOAK_CLIENT_ID, KEYCLOAK_USER, KEYCLOAK_PASSWORD), see keycloak/tofu.sh.
provider "keycloak" {}
