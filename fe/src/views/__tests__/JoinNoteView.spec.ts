import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { NoteAccess, type NoteModel } from '@/api'
import { apiClient } from '@/apiClient'
import { apiError } from '@/__tests__/apiError'
import JoinNoteView from '../JoinNoteView.vue'

vi.mock('@/apiClient', () => ({
  apiClient: {
    sharing: {
      joinSharedNote: vi.fn<typeof apiClient.sharing.joinSharedNote>(),
    },
  },
}))

const joined: NoteModel = {
  note_id: 'n1',
  title: 'Trip',
  content: '',
  is_default: false,
  updated_at: '',
  version: 1,
  access: NoteAccess.WRITE,
}

async function open() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<p>home</p>' } },
      { path: '/shared/:token/join', component: JoinNoteView, props: true },
      { path: '/notes/:id', component: { template: '<p>edit</p>' } },
    ],
  })
  await router.push('/shared/t1/join')
  const wrapper = mount({ template: '<RouterView />' }, { global: { plugins: [router] } })
  await flushPromises()
  return { wrapper, router }
}

beforeEach(() => {
  vi.resetAllMocks()
})

describe('JoinNoteView', () => {
  it('joins the note and opens it in place of this page', async () => {
    vi.mocked(apiClient.sharing.joinSharedNote).mockResolvedValue(joined)
    const { router } = await open()

    expect(apiClient.sharing.joinSharedNote).toHaveBeenCalledExactlyOnceWith('t1')
    expect(router.currentRoute.value.fullPath).toBe('/notes/n1')
    router.back()
    await flushPromises()
    expect(router.currentRoute.value.fullPath).not.toBe('/shared/t1/join')
  })

  it.each([404, 422])('says the link is unavailable on %i', async (status) => {
    vi.mocked(apiClient.sharing.joinSharedNote).mockRejectedValue(apiError(status))
    const { wrapper } = await open()

    expect(wrapper.get('h2').text()).toBe('Note unavailable')
  })

  it('retries when joining failed', async () => {
    vi.mocked(apiClient.sharing.joinSharedNote)
      .mockRejectedValueOnce(apiError(500))
      .mockResolvedValueOnce(joined)
    const { wrapper, router } = await open()

    expect(wrapper.get('[role=alert]').text()).toContain("Couldn't open the note")
    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/notes/n1')
  })
})
