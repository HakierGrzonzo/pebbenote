import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { auth } from '@/auth'
import AuthErrorView from '../AuthErrorView.vue'
import HomeView from '../HomeView.vue'
import SignedOutView from '../SignedOutView.vue'

vi.mock('@/auth', () => ({
  auth: {
    signIn: vi.fn<typeof auth.signIn>(),
    signOut: vi.fn<typeof auth.signOut>(),
    getUsername: vi.fn<typeof auth.getUsername>(),
  },
}))

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe.each([
  ['AuthErrorView', AuthErrorView],
  ['SignedOutView', SignedOutView],
])('%s', (_, view) => {
  it('signs in only when asked to', async () => {
    const wrapper = mount(view)
    expect(auth.signIn).not.toHaveBeenCalled()
    await wrapper.get('button').trigger('click')
    expect(auth.signIn).toHaveBeenCalledExactlyOnceWith('/')
    expect(wrapper.find('[role=alert]').exists()).toBe(false)
  })

  it('says when the login cannot start', async () => {
    vi.mocked(auth.signIn).mockRejectedValue(new Error('down'))
    const wrapper = mount(view)
    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role=alert]').text()).toContain("Couldn't reach the login server")
  })
})

describe('HomeView', () => {
  it('signs out', async () => {
    const wrapper = mount(HomeView)
    await wrapper.get('button').trigger('click')
    expect(auth.signOut).toHaveBeenCalledOnce()
  })

  it('says when the Keycloak session may still be active', async () => {
    vi.mocked(auth.signOut).mockRejectedValue(new Error('down'))
    const wrapper = mount(HomeView)
    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role=alert]').text()).toContain('still be signed in')
  })
})
