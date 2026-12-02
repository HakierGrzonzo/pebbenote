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

export class Auth {
  // Refresh tokens are single use, so parallel requests must share one refresh
  private refreshing: Promise<string> | null = null
  private redirecting: Promise<void> | null = null

  constructor(private readonly manager: AuthManager) {}

  private async endSession(): Promise<never> {
    await this.manager.removeUser()
    throw new NotSignedInError()
  }

  private async refresh(): Promise<string> {
    try {
      const user = await this.manager.signinSilent()
      if (user) return user.access_token
    } catch (e) {
      // Anything else, like Keycloak being down, may work again later
      if (!(e instanceof ErrorResponse && e.error === 'invalid_grant')) throw e
    }
    // The session is over, only a new sign in helps
    return this.endSession()
  }

  async getAccessToken(): Promise<string> {
    if (this.refreshing) return this.refreshing

    const user = await this.manager.getUser()
    if (!user) throw new NotSignedInError()
    if (user.expires_in !== undefined && user.expires_in > EXPIRY_MARGIN_SECONDS) {
      return user.access_token
    }
    // Without a refresh token signinSilent() would load the app in an iframe
    if (!user.refresh_token) return this.endSession()

    this.refreshing ??= this.refresh().finally(() => {
      this.refreshing = null
    })
    return this.refreshing
  }

  /** Leaves the app for the Keycloak login, which returns to `returnTo`. */
  signIn(returnTo: string): Promise<void> {
    // Replaces the current page, going back from Keycloak would only load it
    // again and end up at the same login
    this.redirecting ??= this.manager
      .signinRedirect({ state: { returnTo }, redirectMethod: 'replace' })
      .finally(() => {
        this.redirecting = null
      })
    return this.redirecting
  }

  /** Handles the return from Keycloak, gives the path to continue at. */
  async completeSignIn(): Promise<string> {
    const { state } = await this.manager.signinRedirectCallback()
    return appPath((state as { returnTo?: unknown } | undefined)?.returnTo)
  }

  /** Ends the Keycloak session too, otherwise it would sign right back in. */
  async signOut(): Promise<void> {
    // A refresh finishing later would store the user again
    await this.refreshing?.catch(() => {})
    await this.manager.signoutRedirect()
  }

  async getUsername(): Promise<string | undefined> {
    return (await this.manager.getUser())?.profile.preferred_username
  }
}
