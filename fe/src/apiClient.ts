import { AppClient } from './api'
import { auth, NotSignedInError } from './auth'

async function getToken(): Promise<string> {
  try {
    return await auth.getAccessToken()
  } catch (e) {
    if (e instanceof NotSignedInError) {
      const { pathname, search, hash } = window.location
      await auth.signIn(pathname + search + hash)
    }
    // Fails the request, it can't go out without a token
    throw e
  }
}

// A 401 doesn't start a sign in. The token was just checked, so it means the
// backend rejects what Keycloak issues, and a new sign in would loop.
export const apiClient = new AppClient({
  BASE: import.meta.env.VITE_BACKEND_URL,
  TOKEN: getToken,
})

// For the pages anyone can open, like shared notes: never sends a token, so a
// visitor without an account is never sent to the login
export const publicApiClient = new AppClient({
  BASE: import.meta.env.VITE_BACKEND_URL,
})
