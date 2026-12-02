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
  it('signs out', async () => {
    const wrapper = mount(NavBar, { global: { stubs: ['RouterLink'] } })
    await wrapper.get('button').trigger('click')
    expect(auth.signOut).toHaveBeenCalledOnce()
  })
})
