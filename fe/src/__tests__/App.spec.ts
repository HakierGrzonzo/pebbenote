import { describe, it, expect, vi } from 'vitest'

import { flushPromises, mount } from '@vue/test-utils'
import type { auth } from '@/auth'
import App from '../App.vue'
import router from '../router'

vi.mock('@/auth', () => ({
  NotSignedInError: class extends Error {},
  auth: {
    getAccessToken: vi.fn<typeof auth.getAccessToken>().mockResolvedValue('token'),
    getUsername: vi.fn<typeof auth.getUsername>().mockResolvedValue('alice'),
  },
}))

describe('App', () => {
  it('renders the home view for the signed in user', async () => {
    await router.push('/')
    await router.isReady()

    const wrapper = mount(App, { global: { plugins: [router] } })
    await flushPromises()
    expect(wrapper.text()).toContain('Pebbenote')
    expect(wrapper.text()).toContain('Signed in as alice')
  })
})
