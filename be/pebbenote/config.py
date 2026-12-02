import secrets
from pathlib import Path
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings

type AiProviderKinds = Literal["Ollama", "OpenAI", "Null"]

type EnvironmentKinds = Literal["local", "stage"]


class AppSettings(BaseSettings):
    POSTGRES_DB: str = "postgres"
    POSTGRES_USER: str = "postgres"
    POSTGRES_PASSWORD: str = "postgres"
    POSTGRES_HOST: str = "localhost"
    # The role the API and worker connect as, row level security applies to
    # it. Migrations connect as POSTGRES_USER and create it.
    POSTGRES_APP_USER: str = "pebbenote_app"
    POSTGRES_APP_PASSWORD: str = "pebbenote_app"
    POSTGRES_LOG_QUERIES: bool = False

    AI_PROVIDER: AiProviderKinds = "Ollama"
    CHAT_MODEL: str = "gemma4:e4b"
    DECISION_MODEL: str = "tev1:0.8b"
    CHAT_TEMPERATURE: float = 0

    OIDC_ISSUER: str = "http://localhost:8080/realms/pebbenote"
    OIDC_AUDIENCE: str = "pebbenote-be"
    # Where to fetch the signing keys, when the issuer URL isn't reachable from
    # the backend (in prod Keycloak is reached over the compose network)
    OIDC_JWKS_URL: str | None = None

    ENVIRONMENT: EnvironmentKinds = "local"
    # The built web frontend, served on every path the API doesn't use. Unset
    # in dev, where Vite serves it.
    STATIC_DIR: Path | None = None
    # Where the frontend runs when the backend doesn't serve it (the Vite dev
    # server), share links on the backend's URL are redirected there
    FRONTEND_URL: str | None = None

    REDIS_URL: str = "redis://localhost:6379"
    # How long POST /action/ waits for the LLM before answering 202 Accepted
    ACTION_WAIT_SECONDS: float = 10
    ACTION_MAX_RETRIES: int = 3
    # How often a job starts over because what it read has changed meanwhile
    ACTION_MAX_RERUNS: int = 5
    # A pending action not started for this long has lost its task, the next
    # action queued on its note starts it again
    ACTION_STALE_SECONDS: float = 180
    # How many past revisions of the note the LLM sees, for undo and context
    HISTORY_REVISIONS: int = 10

    # Signs the links to shared notes, changing it cancels all of them. There
    # is no fixed default, anyone could sign links with it. The random one
    # only lasts until the process restarts.
    SHARE_LINK_SECRET: str = Field(
        default_factory=lambda: secrets.token_hex(32), min_length=32
    )
    SHARE_LINK_DAYS: int = 7


settings = AppSettings()
