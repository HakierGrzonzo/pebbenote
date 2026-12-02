import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { auth } from '@/auth'
import AuthErrorView from '../AuthErrorView.vue'
import SignedOutView from '../SignedOutView.vue'

vi.mock('@/auth', () => ({
  auth: {
    signIn: vi.fn<typeof auth.signIn>(),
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
