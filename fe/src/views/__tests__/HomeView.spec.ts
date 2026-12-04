import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { NoteAccess, type NoteModel } from '@/api'
import { apiClient } from '@/apiClient'
import HomeView from '../HomeView.vue'
import { apiError } from '@/__tests__/apiError'
import { answerPopup, withPopups } from '@/__tests__/withPopups'
import { dismissAll } from '@/popup'
import { emit } from '@/__tests__/fakeNoteEvents'

vi.mock('@/useNoteEvents', () => import('@/__tests__/fakeNoteEvents'))

vi.mock('@/apiClient', () => ({
  apiClient: {
    notes: {
      listNotes: vi.fn<typeof apiClient.notes.listNotes>(),
      createNote: vi.fn<typeof apiClient.notes.createNote>(),
      deleteNote: vi.fn<typeof apiClient.notes.deleteNote>(),
      setDefaultNote: vi.fn<typeof apiClient.notes.setDefaultNote>(),
    },
  },
}))

function note(
  note_id: string,
  title: string,
  is_default = false,
  access = NoteAccess.OWNER,
): NoteModel {
  return { note_id, title, is_default, content: '', updated_at: '', version: 1, access }
}

const groceries = note('n1', 'Groceries', true)
const todo = note('n2', 'Todo')

function button(wrapper: VueWrapper, text: string, row: string) {
  return wrapper
    .findAll('button')
    .find((b) => b.text() === text && b.element.closest('tr')?.textContent?.includes(row))!
}

const isDefault = '[title="This note is the default"]'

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

enableAutoUnmount(afterEach)
afterEach(dismissAll)

describe('HomeView', () => {
  it('marks notes shared with the user, only the owner deletes them', async () => {
    const shared = note('n3', 'Trip', false, NoteAccess.WRITE)
    vi.mocked(apiClient.notes.listNotes).mockResolvedValue([groceries, shared])
    const { wrapper } = await open()
    await flushPromises()

    const rows = wrapper.findAll('tbody tr')
    expect(rows[0]!.text()).not.toContain('shared with you')
    expect(rows[1]!.text()).toContain('(shared with you)')
    expect(rows[1]!.findAll('button').map((b) => b.text())).toEqual([])
    expect(rows[1]!.get('a').attributes('href')).toBe('/notes/n3')
  })

  it('lists the notes', async () => {
    vi.mocked(apiClient.notes.listNotes).mockResolvedValue([groceries, todo])
    const { wrapper } = await open()
    expect(wrapper.text()).toContain('Loading...')
    await flushPromises()

    const rows = wrapper.findAll('tbody tr')
    expect(rows[0]!.text()).toContain('Groceries')
    expect(rows[0]!.find(isDefault).exists()).toBe(true)
    expect(rows[1]!.text()).toContain('Todo')
    expect(rows[1]!.find(isDefault).exists()).toBe(false)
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

    await button(wrapper, 'Delete', 'Todo').trigger('click')
    expect(wrapper.get('dialog[open]').text()).toContain('Do you want to delete "Todo"?')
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

    await button(wrapper, 'Delete', 'Groceries').trigger('click')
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

    await button(wrapper, 'Delete', 'Groceries').trigger('click')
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

    await button(wrapper, 'Delete', 'Groceries').trigger('click')
    await answerPopup(wrapper, 'Delete')
    await flushPromises()
    expect(wrapper.get('[role=alert]').text()).toContain('Couldn\'t delete "Groceries"')
    expect(wrapper.find('tbody').text()).toContain('Groceries')
  })

  it('makes a note the default', async () => {
    vi.mocked(apiClient.notes.listNotes)
      .mockResolvedValueOnce([groceries, todo])
      .mockResolvedValueOnce([note('n1', 'Groceries'), note('n2', 'Todo', true)])
    vi.mocked(apiClient.notes.setDefaultNote).mockResolvedValue(note('n2', 'Todo', true))
    const { wrapper } = await open()
    await flushPromises()

    expect(button(wrapper, 'Make default', 'Groceries').attributes('disabled')).toBeDefined()
    expect(button(wrapper, 'Make default', 'Todo').attributes('disabled')).toBeUndefined()
    await button(wrapper, 'Make default', 'Todo').trigger('click')
    const rows = wrapper.findAll('tbody tr')
    expect(rows[0]!.find(isDefault).exists()).toBe(false)
    expect(rows[1]!.find(isDefault).exists()).toBe(true)
    await flushPromises()
    expect(apiClient.notes.setDefaultNote).toHaveBeenCalledExactlyOnceWith('n2')
    expect(apiClient.notes.listNotes).toHaveBeenCalledTimes(2)
    expect(button(wrapper, 'Make default', 'Groceries').attributes('disabled')).toBeUndefined()
    expect(button(wrapper, 'Make default', 'Todo').attributes('disabled')).toBeDefined()
  })

  it('says when a note cannot be made the default', async () => {
    vi.mocked(apiClient.notes.listNotes).mockResolvedValue([groceries, todo])
    vi.mocked(apiClient.notes.setDefaultNote).mockRejectedValue(apiError(500))
    const { wrapper } = await open()
    await flushPromises()

    await button(wrapper, 'Make default', 'Todo').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role=alert]').text()).toContain('Couldn\'t make "Todo" the default')
    expect(wrapper.findAll('tbody tr')[0]!.find(isDefault).exists()).toBe(true)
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

  it('reloads the list when a note changes somewhere else', async () => {
    vi.mocked(apiClient.notes.listNotes).mockResolvedValue([groceries])
    const { wrapper } = await open()
    await flushPromises()

    vi.mocked(apiClient.notes.listNotes).mockResolvedValue([groceries, todo])
    emit({ type: 'note_changed', noteId: 'n2', version: 2, title: 'T' })
    await flushPromises()
    expect(wrapper.findAll('tbody tr')).toHaveLength(2)
    expect(wrapper.text()).not.toContain('Loading...')
  })
})
