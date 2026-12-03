import { describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import WatchSignInView from '../WatchSignInView.vue'

async function open(path: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<p>home</p>' } },
      { path: '/watch', component: WatchSignInView },
    ],
  })
  await router.push(path)
  const wrapper = mount({ template: '<RouterView />' }, { global: { plugins: [router] } })
  await flushPromises()
  return wrapper
}

describe('WatchSignInView', () => {
  it('links to approving the code on Keycloak', async () => {
    const wrapper = await open('/watch?user_code=ABCD-EFGH')

    expect(wrapper.get('strong').text()).toBe('ABCD-EFGH')
    expect(wrapper.get('a[href*="/device"]').attributes('href')).toBe(
      `${import.meta.env.VITE_OIDC_ISSUER}/device?user_code=ABCD-EFGH`,
    )
  })

  it.each(['/watch?user_code=https://evil.example', '/watch?user_code=a&user_code=b'])(
    'rejects a code that is not one, %s',
    async (path) => {
      const wrapper = await open(path)

      expect(wrapper.get('[role=alert]').text()).toContain("doesn't have a valid code")
      expect(wrapper.find('a[href*="/device"]').exists()).toBe(false)
    },
  )

  it('explains where the link comes from without a code', async () => {
    const wrapper = await open('/watch')

    expect(wrapper.text()).toContain("pebbenote's settings")
    expect(wrapper.find('[role=alert]').exists()).toBe(false)
    expect(wrapper.find('a[href*="/device"]').exists()).toBe(false)
  })
})
