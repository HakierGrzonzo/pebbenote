import { describe, it, expect, vi } from 'vitest'

import { flushPromises, mount } from '@vue/test-utils'
import type { auth } from '@/auth'
import App from '../App.vue'
import router from '../router'

vi.mock('@/useNoteEvents', () => import('@/__tests__/fakeNoteEvents'))

vi.mock('@/auth', () => ({
  NotSignedInError: class extends Error {},
  auth: {
    getAccessToken: vi.fn<typeof auth.getAccessToken>().mockResolvedValue('token'),
  },
}))

async function open(path: string) {
  await router.push(path)
  const wrapper = mount(App, { global: { plugins: [router] } })
  await flushPromises()
  return wrapper
}

describe('App', () => {
  it('shows the navbar on signed in pages', async () => {
    const wrapper = await open('/')
    expect(wrapper.get('nav').text()).toContain('PebbeNote')
  })

  it('shows the not found page with the navbar', async () => {
    const wrapper = await open('/nope')
    expect(wrapper.text()).toContain("This page doesn't exist")
    expect(wrapper.find('nav').exists()).toBe(true)
  })

  it('has no navbar on public pages', async () => {
    const wrapper = await open('/signed-out')
    expect(wrapper.text()).toContain("You're signed out")
    expect(wrapper.find('nav').exists()).toBe(false)
  })
})
