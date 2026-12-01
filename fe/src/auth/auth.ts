// OpenID Connect authorization code flow with PKCE against Keycloak
import { ErrorResponse, type UserManager } from 'oidc-client-ts'

// Refresh slightly early so a token doesn't expire mid-request
const EXPIRY_MARGIN_SECONDS = 30

export class NotSignedInError extends Error {
  constructor() {
    super('Not signed in')
    this.name = 'NotSignedInError'
  }
}

export type AuthManager = Pick<
  UserManager,
  | 'getUser'
  | 'removeUser'
  | 'signinRedirect'
  | 'signinRedirectCallback'
  | 'signinSilent'
  | 'signoutRedirect'
>

// Only paths inside the app, "//host" and "/\host" lead to other sites
function appPath(returnTo: unknown): string {
  if (typeof returnTo !== 'string' || !returnTo.startsWith('/')) return '/'
  try {
    const { origin } = window.location
    return new URL(returnTo, origin).origin === origin ? returnTo : '/'
  } catch {
    return '/'
  }
}

export function createAuth(manager: AuthManager) {
  // Refresh tokens are single use, so parallel requests must share one refresh
  let refreshing: Promise<string> | null = null
  let redirecting: Promise<void> | null = null

  async function endSession(): Promise<never> {
    await manager.removeUser()
    throw new NotSignedInError()
  }

  async function refresh(): Promise<string> {
    try {
      const user = await manager.signinSilent()
      if (user) return user.access_token
    } catch (e) {
      // Anything else, like Keycloak being down, may work again later
      if (!(e instanceof ErrorResponse && e.error === 'invalid_grant')) throw e
    }
    // The session is over, only a new sign in helps
    return endSession()
  }

  async function getAccessToken(): Promise<string> {
    if (refreshing) return refreshing

    const user = await manager.getUser()
    if (!user) throw new NotSignedInError()
    if (user.expires_in !== undefined && user.expires_in > EXPIRY_MARGIN_SECONDS) {
      return user.access_token
    }
    // Without a refresh token signinSilent() would load the app in an iframe
    if (!user.refresh_token) return endSession()

    refreshing ??= refresh().finally(() => {
      refreshing = null
    })
    return refreshing
  }

  /** Leaves the app for the Keycloak login, which returns to `returnTo`. */
  function signIn(returnTo: string): Promise<void> {
    // Replaces the current page, going back from Keycloak would only load it
    // again and end up at the same login
    redirecting ??= manager
      .signinRedirect({ state: { returnTo }, redirectMethod: 'replace' })
      .finally(() => {
        redirecting = null
      })
    return redirecting
  }

  /** Handles the return from Keycloak, gives the path to continue at. */
  async function completeSignIn(): Promise<string> {
    const { state } = await manager.signinRedirectCallback()
    return appPath((state as { returnTo?: unknown } | undefined)?.returnTo)
  }

  /** Ends the Keycloak session too, otherwise it would sign right back in. */
  async function signOut(): Promise<void> {
    // A refresh finishing later would store the user again
    await refreshing?.catch(() => {})
    await manager.signoutRedirect()
  }

  async function getUsername(): Promise<string | undefined> {
    return (await manager.getUser())?.profile.preferred_username
  }

  return { getAccessToken, signIn, completeSignIn, signOut, getUsername }
}
