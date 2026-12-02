import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api'
import { apiClient } from '../apiClient'
import { auth, NotSignedInError } from '@/auth'

vi.mock('@/auth', async () => ({
  NotSignedInError: (await import('../auth/auth')).NotSignedInError,
  auth: {
    getAccessToken: vi.fn<typeof auth.getAccessToken>(),
    signIn: vi.fn<typeof auth.signIn>(),
  },
}))

const fetchMock = vi.fn<typeof fetch>()

function answer(status: number, body: unknown) {
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  )
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('fetch', fetchMock)
  window.history.replaceState(null, '', '/?x=1#y')
})

describe('apiClient', () => {
  it('sends the access token to the backend', async () => {
    vi.mocked(auth.getAccessToken).mockResolvedValue('token')
    answer(200, [])
    expect(await apiClient.notes.listNotes()).toEqual([])

    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe('http://localhost:8000/api/note/')
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer token')
  })

  it('goes to the login without a request when the session has ended', async () => {
    vi.mocked(auth.getAccessToken).mockRejectedValue(new NotSignedInError())
    await expect(apiClient.notes.listNotes()).rejects.toBeInstanceOf(NotSignedInError)
    expect(auth.signIn).toHaveBeenCalledExactlyOnceWith('/?x=1#y')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('does not go to the login when the refresh fails for another reason', async () => {
    vi.mocked(auth.getAccessToken).mockRejectedValue(new Error('down'))
    await expect(apiClient.notes.listNotes()).rejects.toThrow('down')
    expect(auth.signIn).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('does not go to the login on a 401', async () => {
    vi.mocked(auth.getAccessToken).mockResolvedValue('token')
    answer(401, { detail: 'Invalid or missing access token' })
    await expect(apiClient.notes.listNotes()).rejects.toBeInstanceOf(ApiError)
    expect(auth.signIn).not.toHaveBeenCalled()
  })
})
