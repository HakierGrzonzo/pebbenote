import { UserManager, WebStorageStateStore } from 'oidc-client-ts'
import { createAuth } from './auth'

export { NotSignedInError } from './auth'

const { origin } = window.location

export const auth = createAuth(
  new UserManager({
    authority: import.meta.env.VITE_OIDC_ISSUER,
    client_id: 'pebbenote-web',
    redirect_uri: `${origin}/auth/callback`,
    post_logout_redirect_uri: `${origin}/signed-out`,
    // The realm has no profile and email scopes, asking for them is an error
    scope: 'openid',
    userStore: new WebStorageStateStore({ store: window.sessionStorage }),
    // getAccessToken() refreshes when needed, a second refresh at the same
    // time would fail. It also lets idle sessions end.
    automaticSilentRenew: false,
  }),
)
