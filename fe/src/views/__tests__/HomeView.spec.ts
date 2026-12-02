import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import type { NoteModel } from '@/api'
import { apiClient } from '@/apiClient'
import HomeView from '../HomeView.vue'
import { apiError } from '@/__tests__/apiError'
import { answerPopup, withPopups } from '@/__tests__/withPopups'
import { dismissAll } from '@/popup'

vi.mock('@/apiClient', () => ({
  apiClient: {
    notes: {
      listNotes: vi.fn<typeof apiClient.notes.listNotes>(),
      createNote: vi.fn<typeof apiClient.notes.createNote>(),
      deleteNote: vi.fn<typeof apiClient.notes.deleteNote>(),
    },
  },
}))

function note(note_id: string, title: string, is_default = false): NoteModel {
  return { note_id, title, is_default, content: '', updated_at: '', version: 1 }
}

const groceries = note('n1', 'Groceries', true)
const todo = note('n2', 'Todo')

async function open() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: HomeView },
      { path: '/notes/:id', component: { template: '<p>edit</p>' } },
    ],
  })
  await router.push('/')
  const wrapper = mount(withPopups(HomeView), { global: { plugins: [router] } })
  return { wrapper, router }
}

beforeEach(() => {
  vi.resetAllMocks()
})

afterEach(dismissAll)

describe('HomeView', () => {
  it('lists the notes', async () => {
    vi.mocked(apiClient.notes.listNotes).mockResolvedValue([groceries, todo])
    const { wrapper } = await open()
    expect(wrapper.text()).toContain('Loading...')
    await flushPromises()

    const rows = wrapper.findAll('tbody tr')
    expect(rows[0]!.text()).toContain('Groceries')
    expect(rows[0]!.find('[title="This note is the default"]').exists()).toBe(true)
    expect(rows[1]!.text()).toContain('Todo')
    expect(rows[1]!.find('[title="This note is the default"]').exists()).toBe(false)
    expect(rows[1]!.get('a').attributes('href')).toBe('/notes/n2')
  })

  it('creates a note and opens it', async () => {
    vi.mocked(apiClient.notes.listNotes).mockResolvedValue([])
    vi.mocked(apiClient.notes.createNote).mockResolvedValue(note('n3', ''))
    const { wrapper, router } = await open()
    await flushPromises()

    expect(wrapper.find('table').exists()).toBe(false)
    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(apiClient.notes.createNote).toHaveBeenCalledExactlyOnceWith('')
    expect(router.currentRoute.value.path).toBe('/notes/n3')
  })

  it('deletes a note when confirmed', async () => {
    vi.mocked(apiClient.notes.listNotes)
      .mockResolvedValueOnce([groceries, todo])
      .mockResolvedValueOnce([groceries])
    const { wrapper } = await open()
    await flushPromises()

    const deleteTodo = wrapper
      .findAll('button')
      .find((b) => b.text() === 'Delete' && b.element.closest('tr')?.textContent?.includes('Todo'))
    await deleteTodo!.trigger('click')
    expect(wrapper.get('[role=dialog]').text()).toContain('Do you want to delete "Todo"?')
    await answerPopup(wrapper, 'Delete')
    expect(wrapper.find('tbody').text()).not.toContain('Todo')
    await flushPromises()
    expect(apiClient.notes.deleteNote).toHaveBeenCalledExactlyOnceWith('n2')
    expect(apiClient.notes.listNotes).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('Groceries')
  })

  it('keeps the note when the delete is cancelled', async () => {
    vi.mocked(apiClient.notes.listNotes).mockResolvedValue([groceries])
    const { wrapper } = await open()
    await flushPromises()

    await wrapper.get('tbody tr button').trigger('click')
    await answerPopup(wrapper, 'Cancel')
    await flushPromises()
    expect(apiClient.notes.deleteNote).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Groceries')
  })

  it('retries when the notes cannot load', async () => {
    vi.mocked(apiClient.notes.listNotes)
      .mockRejectedValueOnce(apiError(500))
      .mockResolvedValueOnce([groceries])
    const { wrapper } = await open()
    await flushPromises()
    expect(wrapper.get('[role=alert]').text()).toContain("Couldn't load your notes")

    await wrapper.get('[role=alert] button').trigger('click')
    await flushPromises()
    expect(wrapper.find('[role=alert]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Groceries')
  })

  it('takes a note deleted elsewhere as deleted', async () => {
    vi.mocked(apiClient.notes.listNotes)
      .mockResolvedValueOnce([groceries])
      .mockResolvedValueOnce([])
    vi.mocked(apiClient.notes.deleteNote).mockRejectedValue(apiError(404))
    const { wrapper } = await open()
    await flushPromises()

    await wrapper.get('tbody tr button').trigger('click')
    await answerPopup(wrapper, 'Delete')
    await flushPromises()
    expect(wrapper.find('[role=alert]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Groceries')
  })

  it('says when a delete fails and shows the note again', async () => {
    vi.mocked(apiClient.notes.listNotes).mockResolvedValue([groceries])
    vi.mocked(apiClient.notes.deleteNote).mockRejectedValue(apiError(500))
    const { wrapper } = await open()
    await flushPromises()

    await wrapper.get('tbody tr button').trigger('click')
    await answerPopup(wrapper, 'Delete')
    await flushPromises()
    expect(wrapper.get('[role=alert]').text()).toContain('Couldn\'t delete "Groceries"')
    expect(wrapper.find('tbody').text()).toContain('Groceries')
  })

  it('says when a note cannot be created', async () => {
    vi.mocked(apiClient.notes.listNotes).mockResolvedValue([])
    vi.mocked(apiClient.notes.createNote).mockRejectedValue(apiError(500))
    const { wrapper, router } = await open()
    await flushPromises()

    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role=alert]').text()).toContain("Couldn't create a note")
    expect(router.currentRoute.value.path).toBe('/')
  })
})
