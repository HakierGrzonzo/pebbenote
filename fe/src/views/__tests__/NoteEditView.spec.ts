import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { EditorView } from '@codemirror/view'
import { NoteAccess, type NoteModel, type NoteViewModel } from '@/api'
import { apiClient } from '@/apiClient'
import NoteEditView from '../NoteEditView.vue'
import ShareDialog from '@/components/ShareDialog.vue'
import { apiError } from '@/__tests__/apiError'
import { answerPopup, withPopups } from '@/__tests__/withPopups'
import { dismissAll } from '@/popup'
import { emit } from '@/__tests__/fakeNoteEvents'

vi.mock('@/useNoteEvents', () => import('@/__tests__/fakeNoteEvents'))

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
  access: NoteAccess.OWNER,
}
const loaded: NoteViewModel = { ...saved, actions: [], last_modified: '' }

async function open() {
  const wrapper = mount(withPopups(NoteEditView), {
    props: { id: 'n1' },
    global: {
      stubs: ['RouterLink', 'ShareDialog'],
    },
  })
  await flushPromises()
  return wrapper
}

type Wrapper = Awaited<ReturnType<typeof open>>

function editorOf(wrapper: Wrapper) {
  return EditorView.findFromDOM(wrapper.get('.cm-editor').element as HTMLElement)!
}

function contentOf(wrapper: Wrapper) {
  return editorOf(wrapper).state.doc.toString()
}

// Replaces the text like typing it
async function setText(wrapper: Wrapper, text: string) {
  const view = editorOf(wrapper)
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } })
  await nextTick()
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
    expect(contentOf(wrapper)).toBe('milk')
  })

  it('saves 2 seconds after typing stops', async () => {
    let finishSave!: (note: NoteModel) => void
    vi.mocked(apiClient.notes.editNoteById).mockImplementation(
      () => new Promise((resolve) => (finishSave = resolve)) as never,
    )
    const wrapper = await open()
    await setText(wrapper, 'milk, eggs')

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

  it('waits 2 seconds after the last change', async () => {
    vi.mocked(apiClient.notes.editNoteById).mockResolvedValue(saved)
    const wrapper = await open()
    await setText(wrapper, 'milk, eggs')
    await vi.advanceTimersByTimeAsync(1500)
    await setText(wrapper, 'milk, eggs, ham')

    await vi.advanceTimersByTimeAsync(1999)
    expect(apiClient.notes.editNoteById).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(apiClient.notes.editNoteById).toHaveBeenCalledExactlyOnceWith('n1', {
      content: 'milk, eggs, ham',
      base_version: 1,
    })
  })

  it('saves unsaved text when leaving', async () => {
    vi.mocked(apiClient.notes.editNoteById).mockResolvedValue(saved)
    const wrapper = await open()
    await setText(wrapper, 'milk, eggs')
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
    expect(wrapper.find('.cm-editor').exists()).toBe(false)
  })

  it('retries when the note cannot load', async () => {
    vi.mocked(apiClient.notes.getNoteById).mockRejectedValueOnce(apiError(500))
    const wrapper = await open()
    expect(wrapper.get('[role=alert]').text()).toContain("Couldn't load the note")

    await wrapper.get('[role=alert] button').trigger('click')
    await flushPromises()
    expect(wrapper.find('[role=alert]').exists()).toBe(false)
    expect(contentOf(wrapper)).toBe('milk')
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

  async function type(wrapper: Wrapper, text: string) {
    await setText(wrapper, text)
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
      expect(contentOf(wrapper)).toBe('milk, bread')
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
      expect(contentOf(wrapper)).toBe('milk, eggs')

      await wrapper.get('[role=alert] button').trigger('click')
      await answerPopup(wrapper, 'Load theirs')
      expect(contentOf(wrapper)).toBe('milk, bread')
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
    expect(wrapper.get('.cm-content').attributes('contenteditable')).toBe('false')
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
    await setText(wrapper, 'milk, eggs, ham')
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
    await setText(wrapper, 'milk, eggs')
    expect(wrapper.text()).toContain('Unsaved changes')
    expect(closeTab()).toBe(true)
  })

  it('saves the text of the previous note when the id changes', async () => {
    vi.mocked(apiClient.notes.editNoteById).mockResolvedValue(saved)
    const wrapper = await open()
    await setText(wrapper, 'milk, eggs')
    await wrapper.setProps({ id: 'n2' })
    await flushPromises()
    expect(apiClient.notes.editNoteById).toHaveBeenCalledExactlyOnceWith('n1', {
      content: 'milk, eggs',
      base_version: 1,
    })
    expect(apiClient.notes.getNoteById).toHaveBeenLastCalledWith('n2')
  })

  describe('after a change somewhere else', () => {
    const theirs: NoteViewModel = {
      ...loaded,
      title: 'Shopping',
      content: 'milk, bread',
      version: 2,
    }

    async function changed(note: NoteViewModel) {
      vi.mocked(apiClient.notes.getNoteById).mockResolvedValue(note)
      emit({ type: 'note_changed', noteId: 'n1', version: note.version, title: note.title })
      await flushPromises()
    }

    it('shows their text', async () => {
      const wrapper = await open()
      await changed(theirs)
      expect(apiClient.notes.getNoteById).toHaveBeenLastCalledWith('n1')
      expect(wrapper.get('h2').text()).toBe('Shopping')
      expect(contentOf(wrapper)).toBe('milk, bread')
      expect(wrapper.text()).not.toContain('Unsaved changes')
      wrapper.unmount()
      expect(apiClient.notes.editNoteById).not.toHaveBeenCalled()
    })

    it('reloads on a resync', async () => {
      const wrapper = await open()
      vi.mocked(apiClient.notes.getNoteById).mockResolvedValue(theirs)
      emit({ type: 'all' })
      await flushPromises()
      expect(contentOf(wrapper)).toBe('milk, bread')
    })

    it('ignores other notes', async () => {
      await open()
      emit({ type: 'note_changed', noteId: 'n2', version: 2, title: 'T' })
      await flushPromises()
      expect(apiClient.notes.getNoteById).toHaveBeenCalledOnce()
    })

    it('does not refetch a version it has', async () => {
      await open()
      await changed(loaded)
      expect(apiClient.notes.getNoteById).toHaveBeenCalledOnce()
    })

    it('shows a new title from the event, keeping typed text', async () => {
      const wrapper = await open()
      await setText(wrapper, 'milk, eggs')
      await changed({ ...loaded, title: 'Shopping' })
      expect(apiClient.notes.getNoteById).toHaveBeenCalledOnce()
      expect(wrapper.get('h2').text()).toBe('Shopping')
      expect(contentOf(wrapper)).toBe('milk, eggs')
      expect(wrapper.text()).toContain('Unsaved changes')
    })

    it('asks before replacing typed text', async () => {
      const wrapper = await open()
      await setText(wrapper, 'milk, eggs')
      await changed(theirs)
      expect(wrapper.get('[role=alert]').text()).toContain('changed somewhere else')
      await answerPopup(wrapper, 'Load theirs')
      expect(contentOf(wrapper)).toBe('milk, bread')
      wrapper.unmount()
      expect(apiClient.notes.editNoteById).not.toHaveBeenCalled()
    })

    it('does not refetch after its own save', async () => {
      vi.mocked(apiClient.notes.editNoteById).mockResolvedValue({
        ...saved,
        content: 'milk, eggs',
        version: 2,
      })
      const wrapper = await open()
      await type(wrapper, 'milk, eggs')
      await changed({ ...loaded, content: 'milk, eggs', version: 2 })
      expect(apiClient.notes.getNoteById).toHaveBeenCalledOnce()
      expect(contentOf(wrapper)).toBe('milk, eggs')
    })

    it('waits for a save, and takes its echo during it for no change', async () => {
      let finishSave!: (note: NoteModel) => void
      vi.mocked(apiClient.notes.editNoteById).mockImplementationOnce(
        () => new Promise((resolve) => (finishSave = resolve)) as never,
      )
      const wrapper = await open()
      await type(wrapper, 'milk, eggs')
      const ours = { ...loaded, content: 'milk, eggs', version: 2 }
      await changed(ours)

      finishSave(ours)
      await flushPromises()
      expect(apiClient.notes.getNoteById).toHaveBeenCalledOnce()
      expect(wrapper.find('dialog[open]').exists()).toBe(false)
      expect(contentOf(wrapper)).toBe('milk, eggs')
    })

    it('ignores a version older than the shown one', async () => {
      vi.mocked(apiClient.notes.editNoteById).mockResolvedValue({
        ...saved,
        content: 'a',
        version: 3,
      })
      const wrapper = await open()
      await type(wrapper, 'a')
      await changed(theirs)
      expect(apiClient.notes.getNoteById).toHaveBeenCalledOnce()
      expect(contentOf(wrapper)).toBe('a')
    })

    it('says when the note was deleted', async () => {
      const wrapper = await open()
      vi.mocked(apiClient.notes.getNoteById).mockRejectedValue(apiError(404))
      emit({ type: 'note_changed', noteId: 'n1', version: 2, title: 'T' })
      await flushPromises()
      expect(wrapper.get('[role=alert]').text()).toContain('This note was deleted')
    })

    it('keeps the note when it can not reload', async () => {
      const wrapper = await open()
      vi.mocked(apiClient.notes.getNoteById).mockRejectedValue(apiError(500))
      emit({ type: 'note_changed', noteId: 'n1', version: 2, title: 'T' })
      await flushPromises()
      expect(wrapper.find('[role=alert]').exists()).toBe(false)
      expect(contentOf(wrapper)).toBe('milk')
    })
  })

  describe('sharing', () => {
    it('shows who the note is shared with when asked', async () => {
      const wrapper = await open()
      expect(wrapper.findComponent(ShareDialog).exists()).toBe(false)

      await wrapper.get('.header button').trigger('click')

      expect(wrapper.getComponent(ShareDialog).props('noteId')).toBe('n1')
    })

    it('hides the sharing when its dialog closes', async () => {
      const wrapper = await open()
      await wrapper.get('.header button').trigger('click')

      wrapper.getComponent(ShareDialog).vm.$emit('close')
      await flushPromises()

      expect(wrapper.findComponent(ShareDialog).exists()).toBe(false)
    })

    it('hides the sharing when another note opens', async () => {
      const wrapper = await open()
      await wrapper.get('.header button').trigger('click')
      vi.mocked(apiClient.notes.getNoteById).mockResolvedValue({ ...loaded, note_id: 'n2' })
      await wrapper.setProps({ id: 'n2' })
      await flushPromises()

      expect(wrapper.findComponent(ShareDialog).exists()).toBe(false)
    })

    it('a note shared with the user is not theirs to share', async () => {
      vi.mocked(apiClient.notes.getNoteById).mockResolvedValue({
        ...loaded,
        access: NoteAccess.WRITE,
      })
      const wrapper = await open()

      expect(wrapper.find('.header button').exists()).toBe(false)
      expect(wrapper.get('.header').text()).toContain('Shared with you')
      // They edit it like their own
      expect(wrapper.get('.cm-content').attributes('contenteditable')).toBe('true')
    })
  })
})
