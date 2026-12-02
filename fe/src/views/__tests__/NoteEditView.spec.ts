import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import vueDebounce from 'vue-debounce'
import type { NoteModel, NoteViewModel } from '@/api'
import { apiClient } from '@/apiClient'
import NoteEditView from '../NoteEditView.vue'

vi.mock('@/apiClient', () => ({
  apiClient: {
    notes: {
      getNoteById: vi.fn<typeof apiClient.notes.getNoteById>(),
      editNoteById: vi.fn<typeof apiClient.notes.editNoteById>(),
    },
  },
}))

const saved: NoteModel = {
  note_id: 'n1',
  title: 'Groceries',
  content: 'milk',
  is_default: false,
  updated_at: '',
  version: 1,
}
const loaded: NoteViewModel = { ...saved, actions: [], last_modified: '' }

async function open() {
  const wrapper = mount(NoteEditView, {
    props: { id: 'n1' },
    global: { directives: { debounce: vueDebounce() } },
  })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers()
  vi.mocked(apiClient.notes.getNoteById).mockResolvedValue(loaded)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('NoteEditView', () => {
  it('shows the note', async () => {
    const wrapper = await open()
    expect(apiClient.notes.getNoteById).toHaveBeenCalledExactlyOnceWith('n1')
    expect(wrapper.get('h2').text()).toBe('Groceries')
    expect(wrapper.get('textarea').element.value).toBe('milk')
  })

  it('saves 2 seconds after typing stops', async () => {
    let finishSave!: (note: NoteModel) => void
    vi.mocked(apiClient.notes.editNoteById).mockImplementation(
      () => new Promise((resolve) => (finishSave = resolve)) as never,
    )
    const wrapper = await open()
    const textarea = wrapper.get('textarea')
    await textarea.setValue('milk, eggs')
    await textarea.trigger('keyup')

    await vi.advanceTimersByTimeAsync(1999)
    expect(apiClient.notes.editNoteById).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(apiClient.notes.editNoteById).toHaveBeenCalledExactlyOnceWith('n1', {
      content: 'milk, eggs',
    })
    expect(wrapper.text()).toContain('Saving...')

    finishSave({ ...saved, content: 'milk, eggs', version: 2 })
    await flushPromises()
    expect(wrapper.text()).not.toContain('Saving...')
  })

  it('saves unsaved text when leaving', async () => {
    vi.mocked(apiClient.notes.editNoteById).mockResolvedValue(saved)
    const wrapper = await open()
    await wrapper.get('textarea').setValue('milk, eggs')
    wrapper.unmount()
    expect(apiClient.notes.editNoteById).toHaveBeenCalledExactlyOnceWith('n1', {
      content: 'milk, eggs',
    })
  })

  it('does not save an unchanged note when leaving', async () => {
    const wrapper = await open()
    wrapper.unmount()
    expect(apiClient.notes.editNoteById).not.toHaveBeenCalled()
  })
})
