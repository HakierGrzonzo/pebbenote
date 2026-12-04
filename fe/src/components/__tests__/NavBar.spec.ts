import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { auth } from '@/auth'
import NavBar from '../NavBar.vue'

vi.mock('@/auth', () => ({
  auth: {
    signOut: vi.fn<typeof auth.signOut>(),
  },
}))

describe('NavBar', () => {
  it('links to the Keycloak account console', () => {
    vi.stubEnv('VITE_OIDC_ISSUER', 'https://auth.example/realms/pebbenote')
    const wrapper = mount(NavBar, { global: { stubs: ['RouterLink'] } })
    const url = new URL(wrapper.get('a').attributes('href')!)
    expect(url.origin + url.pathname).toBe('https://auth.example/realms/pebbenote/account')
    expect(url.searchParams.get('referrer')).toBe('pebbenote-web')
    expect(url.searchParams.get('referrer_uri')).toBe(`${window.location.origin}/`)
    vi.unstubAllEnvs()
  })

  it('signs out', async () => {
    const wrapper = mount(NavBar, { global: { stubs: ['RouterLink'] } })
    await wrapper.get('button').trigger('click')
    expect(auth.signOut).toHaveBeenCalledOnce()
  })
})
