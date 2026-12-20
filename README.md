# Pebbenote

A simple, ollama powered note taking app for the pebble smartwatch!

## Features:

- A FastAPI backend for note storage
    - Ollama for transforming your dictated ramblings into nicely formatted notes
    - Standing instructions ("always sort the grocery list by aisle") are 
      detected by a decision model and stored per user
    - Notes can be shared with a link, viewed in a browser without an account
- A pebble watchapp that can view a note and supports dictation on `select` key press
    - Written in C, TS and uses a generated OpenAPI client!
- A Vue web frontend (only the Keycloak sign in so far)

Sign in from the app's settings page in the Pebble phone app: it links to the web
app, where you approve the watch and manage and share your notes.

App store listing images (icons, banner) live in `pebbenote/store-assets/`.

## How to work on:

Requirements:

- python
- node
- docker
- pebble sdk 4.44 or newer, with pebble-tool 5.1.0 or newer

Ollama (0.35 or newer, for decision models) must run on the host with the
models pulled: `ollama pull gemma4:e4b` and `ollama pull tev1:0.8b`.

The models can be changed with the `CHAT_MODEL` (default `gemma4:e4b`) and
`DECISION_MODEL` (default `tev1:0.8b`) environment variables. Pull whichever
models you configure.

`CHAT_TEMPERATURE` (default `0`) sets the sampling temperature of the chat
model; the decision model is not affected.

Bring up the backend via the following command:

```bash
docker compose up --build --watch
```

Then, run the migrations via `docker compose exec be poetry run alembic upgrade head`

The `pebbenote` Keycloak realm and its clients are defined with OpenTofu in
`keycloak/tofu/`. It reads its settings and secrets from `keycloak/.env.dev`:
copy `keycloak/.env.prod.example` there and set the `TF_VAR_smtp_*` server,
login and addresses. The Keycloak lines
can be dropped for the local one. Create or update the realm with
`keycloak/tofu.sh dev apply` (needs [OpenTofu](https://opentofu.org), state
stays in a local `dev` workspace). After changing `keycloak/tofu/`, run it again. A realm imported
from the old `pebbenote-realm.json` must be adopted once with
`keycloak/tofu-import.sh dev` before that.
The sign-in pages use the `pebbenote` theme from `keycloak/themes/`, which
compose mounts into the Keycloak container.

The `scheduler` container queues the tasks that run on a schedule, the worker runs
them. Every night at 03:00 UTC old revisions are deleted: a note keeps its latest 10
(`HISTORY_REVISIONS`) and everything from the last 30 days (`REVISION_RETENTION_DAYS`),
the instructions keep only the current one, and notes deleted more than 30 days ago
lose all their revisions. To start the cleanup by hand:

```bash
docker compose exec -T worker poetry run python - <<'EOF'
import asyncio
from pebbenote.cleanup.tasks import broker, cleanup_revisions_task

async def main():
    await broker.startup()
    await cleanup_revisions_task.kiq()
    await broker.shutdown()

asyncio.run(main())
EOF
```

Traces, metrics and logs of the API and the worker go over OpenTelemetry to the
`otel-lgtm` container: open Grafana at http://localhost:3000 and use Explore
(Tempo for traces, Prometheus for metrics, Loki for logs). One dictation is one
trace, from the request through the queued task to Postgres and Ollama. The
backend exports only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set (tests run
without it); `OTEL_SDK_DISABLED=true` turns it off.

In the `./fe` folder, run:

- `npm install`, to install js dependencies and tooling
- `npm run dev`, to start the frontend dev server
- `npm run openapi`, to regenerate the openapi client from local BE.

In the `./pebbenote` folder, run:

- `npm install`, to install js dependencies and tooling
- `npm run openapi`, to regenerate the openapi client from local BE.
- `npm run build:dev` to build against the local stack (`docker compose up`), or
  `npm run build:prod` for the deployed one. Then `pebble install --emulator basalt`
  (or `--phone <ip>`).

Environments live in `pebbenote/environments.json` (backend url, Keycloak issuer,
app uuid). Dev has its own uuid and name, so it installs next to prod with separate
settings and sign-in. Building rewrites `uuid`/`displayName` in `package.json`, so
run `npm run build:prod` (or `npm run use-env prod`) before committing. Override
the urls for a one-off build with `PEBBENOTE_BACKEND_URL` / `PEBBENOTE_ISSUER`.
`localhost` only works in the emulator; a real phone needs an `https://` url.

The phone only lets the app reach the hosts in `usesPermissions` in `package.json`.
Building generates it from the environment's urls, don't edit it by hand. For another
backend url set in the app's settings, the phone asks on the first request, which
fails until it is allowed. The emulator doesn't block anything, `pebble logs` warns
about requests the phone would refuse.

The settings page is `pebbenote/src/config.html`, bundled into the app (`configPage`).
It has no access to the backend, it sends messages to the app's phone side
(`src/ts/configMessages.ts`). `pebble emu-app-config` opens it in the emulator. It
needs a Pebble app with config pages: they are on for everyone since 2.0.0, and were
part of an opt-in preview in 1.16 to 1.18. Older ones can't open the settings.
The page only has the backend URL and signing in and out. Notes are managed in the
web app: the page links to it on the backend URL, to `/watch?user_code=...` for
approving the device sign-in, which sends the user on to Keycloak's device page.
In dev the backend redirects `/watch` to the frontend dev server.

`pebbenote/scripts/screenshots.sh [platform...]` retakes the screenshots in
`pebbenote/screenshots/` on the emulators, signed in to the local stack as `dev`.
Releases: bump `version` in both `cli/pyproject.toml` and `pebbenote/package.json`
(they share it) and merge, then tag master with an annotated tag, its message is the
release notes, and run the `Release` workflow on master with it:

```sh
git switch master && git pull
git tag -a v1.6.1 -m "<release notes>" && git push origin v1.6.1
gh workflow run release.yml --ref master -f tag=v1.6.1
```

The workflow (`.github/workflows/release.yml`) runs on master, not on the tag,
because the appstore only trusts GitHub OIDC tokens of the master branch (the
dashboard's Publish from GitHub Actions entry). It checks the tag is on master and
matches both versions, and publishes each part that changed since the previous `v*` tag (version
bumps don't count, see `scripts/changed-since.sh`): the CLI to PyPI and the watchapp
to the Rebble appstore, both with GitHub OIDC, no tokens in the repo. The watchapp
release goes live at once, with the screenshots above. When a publish fails,
use Re-run failed jobs on the run: PyPI skips a version it already has, but the
appstore refuses one, so a new run for a tag the store already got fails there. `pebbenote/scripts/publish.sh
"<release notes>"` still publishes by hand (needs `pebble login`).

### Git hooks

Linting and formatting (`ruff` for `./be`, `eslint` and `prettier` for the watchapp's TS,
`clang-format` for its C) run via [pre-commit](https://pre-commit.com). The `eslint` hook
uses the local install, so run `npm install` in `./pebbenote` first. Install it (e.g. `pipx install pre-commit`),
then run `pre-commit install` once in the repo root. Use `pre-commit run --all-files`
to check everything.

Refer to `pebble sdk` docs for further instructions.

## Production

`docker-compose.prod.yml` runs the stack on the compose network, with no db or
redis ports published. It is configured from an env file:

```bash
cp .env.prod.example .env.prod   # then fill in the values
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
docker compose -f docker-compose.prod.yml --env-file .env.prod exec be poetry run alembic upgrade head
```

The Keycloak realm is applied with OpenTofu, with the URL and admin login of
that Keycloak and the SMTP server, login and addresses from `keycloak/.env.prod`. A realm imported
from the old `pebbenote-realm.json` is adopted once with
`keycloak/tofu-import.sh prod`. Check the plan before applying:

```bash
cp keycloak/.env.prod.example keycloak/.env.prod   # then fill in the values
keycloak/tofu-import.sh prod   # only once, for an existing realm
keycloak/tofu.sh prod plan
keycloak/tofu.sh prod apply
```

The state is a local file (`keycloak/tofu/terraform.tfstate.d/prod/`), only on
the machine that ran it, so back it up. Without it, adopt the realm again with
`tofu-import.sh`.

The SMTP password is write-only, it is not in the state and a changed one
doesn't show up in the plan: bump `smtp_password_version` in
`keycloak/tofu/variables.tf` (or pass `-var smtp_password_version=...`) to
send it to Keycloak.

The backend connects as `pebbenote_app`, a role the migrations create with
`POSTGRES_APP_PASSWORD` from the env file. Row level security limits it to
the signed-in user's rows. To change the password, set it and run the
migrations again, or `ALTER ROLE` by hand.

The owner of a note shares it with a link: anyone with a read link views the
note without signing in, a write link lets people sign in (or register) and
add the note to their notes, to edit and dictate into it. Links work until the
owner revokes them or makes the note private, which also removes everyone who
joined; they are stored in `note_share` and `note_member`. They are opened at `/shared/` on the backend, a page of the web frontend that reads
the note from `/api/shared/`, so a reverse proxy must not ask for a login on
either. They also show up in the access logs and traces in Grafana.

Grafana with the backend's telemetry is published on `GRAFANA_PORT` (default
3000), meant to be put behind a reverse proxy on the LAN.

The `be` container serves the web frontend too: its image builds `fe/` and
FastAPI serves the files on every path outside `/api`, with `index.html`
for the frontend's own routes (like `/auth/callback` and `/shared/`). A reverse proxy sends
the whole domain to `BE_PORT`. The allowed URLs are set on the `pebbenote-web`
client. For another domain, change them in `keycloak/tofu/prod.tfvars` and
apply, and set the issuer and `VITE_SITE_URL` (for the link preview image) in
`fe/.env.production`. They are built into the image, so
rebuild `be` after changing them.

The API is under `/api`. `/note`, `/action` and `/instruction` without it
still work for watchapps and CLIs released before the move, they are left out
of the OpenAPI schema and can go once those have updated.
