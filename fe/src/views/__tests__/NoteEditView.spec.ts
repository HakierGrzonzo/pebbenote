import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import vueDebounce from 'vue-debounce'
import type { NoteModel, NoteViewModel } from '@/api'
import { apiClient } from '@/apiClient'
import NoteEditView from '../NoteEditView.vue'
import { apiError } from '@/__tests__/apiError'
import { answerPopup, withPopups } from '@/__tests__/withPopups'
import { dismissAll } from '@/popup'

vi.mock('@/apiClient', () => ({
  apiClient: {
    notes: {
      getNoteById: vi.fn<typeof apiClient.notes.getNoteById>(),
      editNoteById: vi.fn<typeof apiClient.notes.editNoteById>(),
      shareNote: vi.fn<typeof apiClient.notes.shareNote>(),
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
  const wrapper = mount(withPopups(NoteEditView), {
    props: { id: 'n1' },
    global: { directives: { debounce: vueDebounce() }, stubs: ['RouterLink'] },
  })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers()
  vi.mocked(apiClient.notes.getNoteById).mockResolvedValue(loaded)
})

enableAutoUnmount(afterEach)

afterEach(() => {
  vi.useRealTimers()
  dismissAll()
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
      base_version: 1,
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
    await flushPromises()
    expect(apiClient.notes.editNoteById).toHaveBeenCalledExactlyOnceWith('n1', {
      content: 'milk, eggs',
      base_version: 1,
    })
  })

  it('does not save an unchanged note when leaving', async () => {
    const wrapper = await open()
    wrapper.unmount()
    await flushPromises()
    expect(apiClient.notes.editNoteById).not.toHaveBeenCalled()
  })

  it.each([404, 422])('says when the note does not exist (%i)', async (status) => {
    vi.mocked(apiClient.notes.getNoteById).mockRejectedValue(apiError(status))
    const wrapper = await open()
    expect(wrapper.text()).toContain("This note doesn't exist")
    expect(wrapper.find('textarea').exists()).toBe(false)
  })

  it('retries when the note cannot load', async () => {
    vi.mocked(apiClient.notes.getNoteById).mockRejectedValueOnce(apiError(500))
    const wrapper = await open()
    expect(wrapper.get('[role=alert]').text()).toContain("Couldn't load the note")

    await wrapper.get('[role=alert] button').trigger('click')
    await flushPromises()
    expect(wrapper.find('[role=alert]').exists()).toBe(false)
    expect(wrapper.get('textarea').element.value).toBe('milk')
  })

  it('loads the next note when the id changes', async () => {
    const wrapper = await open()
    vi.mocked(apiClient.notes.getNoteById).mockResolvedValue({
      ...loaded,
      note_id: 'n2',
      title: 'Todo',
    })
    await wrapper.setProps({ id: 'n2' })
    await flushPromises()
    expect(apiClient.notes.getNoteById).toHaveBeenLastCalledWith('n2')
    expect(wrapper.get('h2').text()).toBe('Todo')
  })

  async function type(wrapper: Awaited<ReturnType<typeof open>>, text: string) {
    const textarea = wrapper.get('textarea')
    await textarea.setValue(text)
    await textarea.trigger('keyup')
    await vi.advanceTimersByTimeAsync(2000)
    await flushPromises()
  }

  it('bases each save on the version the last one made', async () => {
    vi.mocked(apiClient.notes.editNoteById)
      .mockResolvedValueOnce({ ...saved, content: 'a', version: 2 })
      .mockResolvedValueOnce({ ...saved, content: 'ab', version: 3 })
    const wrapper = await open()
    await type(wrapper, 'a')
    await type(wrapper, 'ab')
    expect(apiClient.notes.editNoteById).toHaveBeenLastCalledWith('n1', {
      content: 'ab',
      base_version: 2,
    })
  })

  describe('when the note changed somewhere else', () => {
    const theirs: NoteModel = { ...saved, content: 'milk, bread', version: 5 }

    async function conflicted() {
      vi.mocked(apiClient.notes.editNoteById).mockRejectedValueOnce(
        apiError(409, { detail: 'changed', current: theirs }),
      )
      const wrapper = await open()
      await type(wrapper, 'milk, eggs')
      expect(wrapper.get('[role=alert]').text()).toContain('changed somewhere else')
      expect(wrapper.get('dialog[open]').text()).toContain('changed somewhere else')
      return wrapper
    }

    it('stops saving until asked', async () => {
      const wrapper = await conflicted()
      await type(wrapper, 'milk, eggs, ham')
      wrapper.unmount()
      expect(apiClient.notes.editNoteById).toHaveBeenCalledOnce()
    })

    it('loads their text', async () => {
      const wrapper = await conflicted()
      await answerPopup(wrapper, 'Load theirs')
      expect(wrapper.get('textarea').element.value).toBe('milk, bread')
      expect(wrapper.find('[role=alert]').exists()).toBe(false)
      wrapper.unmount()
      expect(apiClient.notes.editNoteById).toHaveBeenCalledOnce()
    })

    it('saves mine over theirs', async () => {
      vi.mocked(apiClient.notes.editNoteById).mockResolvedValue({ ...saved, version: 6 })
      const wrapper = await conflicted()
      await answerPopup(wrapper, 'Keep mine')
      await flushPromises()
      expect(apiClient.notes.editNoteById).toHaveBeenLastCalledWith('n1', {
        content: 'milk, eggs',
        base_version: 5,
      })
      expect(wrapper.find('[role=alert]').exists()).toBe(false)
    })

    it('asks again after the popup is dismissed', async () => {
      const wrapper = await conflicted()
      wrapper.get<HTMLDialogElement>('dialog').element.close()
      await flushPromises()
      expect(wrapper.find('dialog[open]').exists()).toBe(false)
      expect(wrapper.get('textarea').element.value).toBe('milk, eggs')

      await wrapper.get('[role=alert] button').trigger('click')
      await answerPopup(wrapper, 'Load theirs')
      expect(wrapper.get('textarea').element.value).toBe('milk, bread')
    })

    it('closes the popup when another note opens', async () => {
      const wrapper = await conflicted()
      await wrapper.setProps({ id: 'n2' })
      await flushPromises()
      expect(apiClient.notes.getNoteById).toHaveBeenLastCalledWith('n2')
      expect(wrapper.find('dialog[open]').exists()).toBe(false)
      expect(wrapper.find('[role=alert]').exists()).toBe(false)
    })
  })

  it('says when the note was deleted', async () => {
    vi.mocked(apiClient.notes.editNoteById).mockRejectedValue(apiError(404))
    const wrapper = await open()
    await type(wrapper, 'milk, eggs')
    expect(wrapper.get('[role=alert]').text()).toContain('This note was deleted')
    expect(wrapper.get('textarea').attributes('readonly')).toBeDefined()
  })

  it('tries again after a failed save', async () => {
    vi.mocked(apiClient.notes.editNoteById)
      .mockRejectedValueOnce(apiError(500))
      .mockResolvedValueOnce({ ...saved, content: 'milk, eggs', version: 2 })
    const wrapper = await open()
    await type(wrapper, 'milk, egg')
    expect(wrapper.get('[role=alert]').text()).toContain("Couldn't save")
    await type(wrapper, 'milk, eggs')
    expect(apiClient.notes.editNoteById).toHaveBeenLastCalledWith('n1', {
      content: 'milk, eggs',
      base_version: 1,
    })
    expect(wrapper.find('[role=alert]').exists()).toBe(false)
  })

  it('saves text typed during a save right after it', async () => {
    let finishSave!: (note: NoteModel) => void
    vi.mocked(apiClient.notes.editNoteById)
      .mockImplementationOnce(() => new Promise((resolve) => (finishSave = resolve)) as never)
      .mockResolvedValueOnce({ ...saved, content: 'milk, eggs, ham', version: 3 })
    const wrapper = await open()
    await type(wrapper, 'milk, eggs')
    await type(wrapper, 'milk, eggs, ham')
    expect(apiClient.notes.editNoteById).toHaveBeenCalledOnce()

    finishSave({ ...saved, content: 'milk, eggs', version: 2 })
    await flushPromises()
    expect(apiClient.notes.editNoteById).toHaveBeenLastCalledWith('n1', {
      content: 'milk, eggs, ham',
      base_version: 2,
    })
    expect(wrapper.text()).not.toContain('Unsaved changes')
  })

  it('saves the latest text when leaving during a save', async () => {
    let finishSave!: (note: NoteModel) => void
    vi.mocked(apiClient.notes.editNoteById)
      .mockImplementationOnce(() => new Promise((resolve) => (finishSave = resolve)) as never)
      .mockResolvedValueOnce(saved)
    const wrapper = await open()
    await type(wrapper, 'milk, eggs')
    await wrapper.get('textarea').setValue('milk, eggs, ham')
    wrapper.unmount()

    finishSave({ ...saved, content: 'milk, eggs', version: 2 })
    await flushPromises()
    expect(apiClient.notes.editNoteById).toHaveBeenLastCalledWith('n1', {
      content: 'milk, eggs, ham',
      base_version: 2,
    })
  })

  it('warns before closing the tab only with unsaved text', async () => {
    const closeTab = () => {
      const event = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    }
    const wrapper = await open()
    expect(closeTab()).toBe(false)
    await wrapper.get('textarea').setValue('milk, eggs')
    expect(wrapper.text()).toContain('Unsaved changes')
    expect(closeTab()).toBe(true)
  })

  it('saves the text of the previous note when the id changes', async () => {
    vi.mocked(apiClient.notes.editNoteById).mockResolvedValue(saved)
    const wrapper = await open()
    await wrapper.get('textarea').setValue('milk, eggs')
    await wrapper.setProps({ id: 'n2' })
    await flushPromises()
    expect(apiClient.notes.editNoteById).toHaveBeenCalledExactlyOnceWith('n1', {
      content: 'milk, eggs',
      base_version: 1,
    })
    expect(apiClient.notes.getNoteById).toHaveBeenLastCalledWith('n2')
  })

  describe('sharing', () => {
    const link = { path: '/shared/a.b.c', expires_at: '2026-12-09T10:00:00Z' }
    const url = `${window.location.origin}/shared/a.b.c`
    let writeText: ReturnType<typeof vi.fn<(text: string) => Promise<void>>>

    beforeEach(() => {
      writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue()
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    })

    async function share(wrapper: Awaited<ReturnType<typeof open>>) {
      await wrapper.get('.header button').trigger('click')
      await flushPromises()
    }

    it('makes a link to the note and copies it', async () => {
      vi.mocked(apiClient.notes.shareNote).mockResolvedValue(link)
      const wrapper = await open()
      await share(wrapper)

      expect(apiClient.notes.shareNote).toHaveBeenCalledExactlyOnceWith('n1')
      expect(writeText).toHaveBeenCalledExactlyOnceWith(url)
      expect(wrapper.get<HTMLInputElement>('.share input').element.value).toBe(url)
      expect(wrapper.get('[role=status]').text()).toContain(
        'Copied. Anyone with this link can view the note until',
      )
    })

    it('shows the link when it cannot be copied', async () => {
      vi.mocked(apiClient.notes.shareNote).mockResolvedValue(link)
      writeText.mockRejectedValue(new Error('denied'))
      const wrapper = await open()
      await share(wrapper)

      expect(wrapper.get<HTMLInputElement>('.share input').element.value).toBe(url)
      expect(wrapper.get('[role=status]').text()).not.toContain('Copied')
    })

    it('says when the link cannot be made', async () => {
      vi.mocked(apiClient.notes.shareNote).mockRejectedValue(apiError(500))
      const wrapper = await open()
      await share(wrapper)

      expect(wrapper.get('[role=alert]').text()).toContain("Couldn't make a link")
      expect(wrapper.find('.share').exists()).toBe(false)
    })

    it('forgets the link when another note opens', async () => {
      vi.mocked(apiClient.notes.shareNote).mockResolvedValue(link)
      const wrapper = await open()
      await share(wrapper)
      await wrapper.setProps({ id: 'n2' })
      await flushPromises()

      expect(wrapper.find('.share').exists()).toBe(false)
    })

    it('drops a link that arrives after another note opened', async () => {
      let finish!: (value: typeof link) => void
      vi.mocked(apiClient.notes.shareNote).mockImplementation(
        () => new Promise((resolve) => (finish = resolve)) as never,
      )
      const wrapper = await open()
      await wrapper.get('.header button').trigger('click')
      vi.mocked(apiClient.notes.getNoteById).mockResolvedValue({ ...loaded, note_id: 'n2' })
      await wrapper.setProps({ id: 'n2' })
      await flushPromises()
      finish(link)
      await flushPromises()

      expect(writeText).not.toHaveBeenCalled()
      expect(wrapper.find('.share').exists()).toBe(false)
    })
  })
})
