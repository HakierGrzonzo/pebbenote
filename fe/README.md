# Pebbenote frontend

Web frontend for Pebbenote: Vue 3, Vue Router and Vite.

```sh
npm install
npm run dev               # dev server with hot reload
npm run build             # type check and production build
npm run test:unit         # Vitest in watch mode, add `-- --run` for a single run
npm run lint              # oxlint and eslint, with fixes
npm run format            # prettier on src/
npm run lint-check        # same as lint, without fixes (CI)
npm run format-check      # same as format, without writing (CI)
npm run openapi           # regenerate src/api/ from the local backend
```

`src/api/` is generated, don't edit it by hand. `npm run openapi` needs the
backend running locally (`docker compose up`), it reads
`http://localhost:8000/openapi.json`.

## State

Keep the state of one thing in one `ref`, typed as a union of the states it
can be in, instead of several refs or booleans that have to change together:

```ts
type Share =
  | { state: 'idle' }
  | { state: 'sharing' }
  | { state: 'failed' }
  | { state: 'shared'; url: string; copied: boolean }
const share = ref<Share>({ state: 'idle' })
```

The template then checks `share.state`, and TypeScript only lets it read
`share.url` where the state is `'shared'`.

## Sign in

Every page needs a Keycloak sign in, unless its route has `meta: { public: true }`.
It is the authorization code flow with PKCE, with the public `pebbenote-web`
client and the `oidc-client-ts` library. The code is in `src/auth/`.

- Tokens are in `sessionStorage`, so each tab has its own. A new tab signs in
  without a password while the Keycloak session is active.
- `auth.getAccessToken()` refreshes the token when needed. Refresh tokens are
  single use, so don't refresh in any other way.
- Call the backend with `apiClient` from `src/apiClient.ts`, it sends the
  token. When the session has ended it goes to the login instead. Public
  pages, like the shared note at `/shared/:token`, use `publicApiClient`,
  which never sends a token or starts a sign in.
- Signing out ends the Keycloak session too. Other tabs can use their access
  token until it expires, 10 minutes at most.

The `pebbenote-web` client comes from `../keycloak/tofu.sh dev apply`.
Keycloak only redirects back to the URLs in `../keycloak/tofu/dev.tfvars`, so the dev server always uses port 5173. Open it as `localhost`, not
`127.0.0.1`. `npm run preview` can't sign in, its URL isn't one of them.

`.env` (local) and `.env.production` set where the services are. To change them
for a single run, set them in the shell. They end up in the built files, so
don't put secrets there.

| Variable           | Meaning                                                |
| ------------------ | ------------------------------------------------------ |
| `VITE_OIDC_ISSUER` | Keycloak realm URL                                     |
| `VITE_BACKEND_URL` | Backend URL, empty when it has the frontend's origin   |
