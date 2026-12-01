import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ErrorResponse, User } from 'oidc-client-ts'
import { createAuth, NotSignedInError } from '../auth'

function makeUser(token: string, expiresIn: number, refreshToken: string | null = 'refresh') {
  return new User({
    access_token: token,
    refresh_token: refreshToken ?? undefined,
    token_type: 'Bearer',
    expires_at: Math.floor(Date.now() / 1000) + expiresIn,
    profile: {
      sub: 'id',
      iss: 'issuer',
      aud: 'pebbenote-web',
      exp: 0,
      iat: 0,
      preferred_username: 'alice',
    },
  })
}

const manager = {
  getUser: vi.fn<() => Promise<User | null>>(),
  removeUser: vi.fn<() => Promise<void>>(),
  signinRedirect: vi.fn<() => Promise<void>>(),
  signinRedirectCallback: vi.fn<() => Promise<User>>(),
  signinSilent: vi.fn<() => Promise<User | null>>(),
  signoutRedirect: vi.fn<() => Promise<void>>(),
}

let auth: ReturnType<typeof createAuth>

beforeEach(() => {
  vi.resetAllMocks()
  auth = createAuth(manager)
})

describe('getAccessToken', () => {
  it('returns a valid token without a refresh', async () => {
    manager.getUser.mockResolvedValue(makeUser('valid', 300))
    expect(await auth.getAccessToken()).toBe('valid')
    expect(manager.signinSilent).not.toHaveBeenCalled()
  })

  it('refreshes a token that is about to expire once for parallel calls', async () => {
    manager.getUser.mockResolvedValue(makeUser('old', 20))
    manager.signinSilent.mockResolvedValue(makeUser('new', 600))
    const tokens = await Promise.all([auth.getAccessToken(), auth.getAccessToken()])
    expect(tokens).toEqual(['new', 'new'])
    expect(manager.signinSilent).toHaveBeenCalledOnce()
  })

  it('fails when nobody is signed in', async () => {
    manager.getUser.mockResolvedValue(null)
    await expect(auth.getAccessToken()).rejects.toBeInstanceOf(NotSignedInError)
  })

  it('ends the session without a refresh token', async () => {
    manager.getUser.mockResolvedValue(makeUser('old', -1, null))
    await expect(auth.getAccessToken()).rejects.toBeInstanceOf(NotSignedInError)
    expect(manager.signinSilent).not.toHaveBeenCalled()
    expect(manager.removeUser).toHaveBeenCalledOnce()
  })

  it('ends the session when the refresh token is rejected', async () => {
    manager.getUser.mockResolvedValue(makeUser('old', -1))
    manager.signinSilent.mockRejectedValue(new ErrorResponse({ error: 'invalid_grant' }))
    await expect(auth.getAccessToken()).rejects.toBeInstanceOf(NotSignedInError)
    expect(manager.removeUser).toHaveBeenCalledOnce()
  })

  it('keeps the session on a network error, and can refresh later', async () => {
    manager.getUser.mockResolvedValue(makeUser('old', -1))
    manager.signinSilent.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await expect(auth.getAccessToken()).rejects.toThrow('Failed to fetch')
    expect(manager.removeUser).not.toHaveBeenCalled()

    manager.signinSilent.mockResolvedValueOnce(makeUser('new', 600))
    expect(await auth.getAccessToken()).toBe('new')
  })
})

describe('signIn', () => {
  it('shares one redirect between parallel calls', async () => {
    manager.signinRedirect.mockResolvedValue()
    await Promise.all([auth.signIn('/a?b=1#c'), auth.signIn('/other')])
    expect(manager.signinRedirect).toHaveBeenCalledExactlyOnceWith({
      state: { returnTo: '/a?b=1#c' },
      redirectMethod: 'replace',
    })
  })

  it('can be tried again after a failure', async () => {
    manager.signinRedirect.mockRejectedValueOnce(new Error('down'))
    await expect(auth.signIn('/')).rejects.toThrow('down')
    manager.signinRedirect.mockResolvedValueOnce()
    await auth.signIn('/')
    expect(manager.signinRedirect).toHaveBeenCalledTimes(2)
  })
})

describe('completeSignIn', () => {
  it.each([
    [{ returnTo: '/a?b=1#c' }, '/a?b=1#c'],
    [{ returnTo: 'https://example.com/' }, '/'],
    [{ returnTo: '//example.com' }, '/'],
    [{ returnTo: '/\\example.com' }, '/'],
    [{ returnTo: '//' }, '/'],
    [{ returnTo: 1 }, '/'],
    [undefined, '/'],
  ])('with the state %j continues at %s', async (state, expected) => {
    const user = new User({ ...makeUser('token', 600), userState: state })
    manager.signinRedirectCallback.mockResolvedValue(user)
    expect(await auth.completeSignIn()).toBe(expected)
  })
})

describe('signOut', () => {
  it('waits for a running refresh, even a failing one', async () => {
    manager.getUser.mockResolvedValue(makeUser('old', -1))
    let fail!: (e: Error) => void
    manager.signinSilent.mockReturnValue(new Promise((_, reject) => (fail = reject)))
    const refreshed = auth.getAccessToken().catch((e) => e)
    await vi.waitFor(() => expect(manager.signinSilent).toHaveBeenCalled())

    const signedOut = auth.signOut()
    await Promise.resolve()
    expect(manager.signoutRedirect).not.toHaveBeenCalled()

    fail(new Error('down'))
    await signedOut
    expect(await refreshed).toEqual(new Error('down'))
    expect(manager.signoutRedirect).toHaveBeenCalledOnce()
  })
})

describe('getUsername', () => {
  it('comes from the ID token', async () => {
    manager.getUser.mockResolvedValue(makeUser('token', 600))
    expect(await auth.getUsername()).toBe('alice')
  })
})
