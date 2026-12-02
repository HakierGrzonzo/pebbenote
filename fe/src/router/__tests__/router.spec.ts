import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import { auth, NotSignedInError } from '@/auth'
import { createAppRouter } from '..'

vi.mock('@/auth', async () => ({
  NotSignedInError: (await import('../../auth/auth')).NotSignedInError,
  auth: {
    getAccessToken: vi.fn<typeof auth.getAccessToken>(),
    signIn: vi.fn<typeof auth.signIn>(),
    completeSignIn: vi.fn<typeof auth.completeSignIn>(),
  },
}))

async function open(path: string) {
  const router = createAppRouter(createMemoryHistory())
  await router.push(path)
  return router.currentRoute.value
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('protected pages', () => {
  it('open when signed in', async () => {
    vi.mocked(auth.getAccessToken).mockResolvedValue('token')
    expect((await open('/')).name).toBe('home')
    expect(auth.signIn).not.toHaveBeenCalled()
  })

  it('include the not found page', async () => {
    vi.mocked(auth.getAccessToken).mockResolvedValue('token')
    expect((await open('/nope/deeper')).name).toBe('not-found')
  })

  it('go to the login and keep the full path', async () => {
    vi.mocked(auth.getAccessToken).mockRejectedValue(new NotSignedInError())
    const route = await open('/?x=1#y')
    expect(auth.signIn).toHaveBeenCalledExactlyOnceWith('/?x=1#y')
    expect(route.matched).toEqual([])
  })

  it('show the error page when the login cannot start', async () => {
    vi.mocked(auth.getAccessToken).mockRejectedValue(new NotSignedInError())
    vi.mocked(auth.signIn).mockRejectedValue(new Error('down'))
    expect((await open('/')).name).toBe('auth-error')
    expect(auth.signIn).toHaveBeenCalledOnce()
  })

  it('show the error page when the refresh cannot reach Keycloak', async () => {
    vi.mocked(auth.getAccessToken).mockRejectedValue(new Error('down'))
    expect((await open('/')).name).toBe('auth-error')
    expect(auth.signIn).not.toHaveBeenCalled()
  })
})

describe('public pages', () => {
  it.each(['/signed-out', '/auth/error', '/shared/token'])('%s opens signed out', async (path) => {
    expect((await open(path)).path).toBe(path)
    expect(auth.getAccessToken).not.toHaveBeenCalled()
    expect(auth.signIn).not.toHaveBeenCalled()
  })
})

describe('callback', () => {
  it('continues at the page asked for', async () => {
    vi.mocked(auth.completeSignIn).mockResolvedValue('/?x=1#y')
    vi.mocked(auth.getAccessToken).mockResolvedValue('token')
    expect((await open('/auth/callback?code=c&state=s')).fullPath).toBe('/?x=1#y')
  })

  it('goes home when it fails but there is a session', async () => {
    vi.mocked(auth.completeSignIn).mockRejectedValue(new Error('No matching state'))
    vi.mocked(auth.getAccessToken).mockResolvedValue('token')
    expect((await open('/auth/callback?code=c&state=s')).fullPath).toBe('/')
  })

  it('shows the error page when it fails signed out', async () => {
    vi.mocked(auth.completeSignIn).mockRejectedValue(new Error('access_denied'))
    vi.mocked(auth.getAccessToken).mockRejectedValue(new NotSignedInError())
    expect((await open('/auth/callback?error=access_denied')).name).toBe('auth-error')
    expect(auth.signIn).not.toHaveBeenCalled()
  })
})
