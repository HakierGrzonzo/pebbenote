import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { ShareAccess, type NoteSharingModel, type ShareLinkModel } from '@/api'
import { apiClient } from '@/apiClient'
import { apiError } from '@/__tests__/apiError'
import { answerPopup, withPopups } from '@/__tests__/withPopups'
import { dismissAll } from '@/popup'
import NoteSharing from '../NoteSharing.vue'
import { emit } from '@/__tests__/fakeNoteEvents'

vi.mock('@/useNoteEvents', () => import('@/__tests__/fakeNoteEvents'))

vi.mock('@/apiClient', () => ({
  apiClient: {
    sharing: {
      getNoteSharing: vi.fn<typeof apiClient.sharing.getNoteSharing>(),
      shareNote: vi.fn<typeof apiClient.sharing.shareNote>(),
      revokeShareLink: vi.fn<typeof apiClient.sharing.revokeShareLink>(),
      removeNoteMember: vi.fn<typeof apiClient.sharing.removeNoteMember>(),
      makeNotePrivate: vi.fn<typeof apiClient.sharing.makeNotePrivate>(),
    },
  },
}))

function link(access: ShareAccess): ShareLinkModel {
  return { note_share_id: `s-${access}`, access, path: `/shared/${access}-token`, created_at: '' }
}

const viewLink = link(ShareAccess.READ)
const editLink = link(ShareAccess.WRITE)
const friend = { note_member_id: 'm1', member_name: 'alice', created_at: '2026-12-01T10:00:00Z' }
const nothing: NoteSharingModel = { links: [], members: [] }

let writeText: ReturnType<typeof vi.fn<(text: string) => Promise<void>>>

async function open() {
  const wrapper = mount(withPopups(NoteSharing), { props: { noteId: 'n1' } })
  await flushPromises()
  return wrapper
}

function button(wrapper: VueWrapper, text: string, within = '') {
  const found = wrapper.findAll(`${within} button`).find((b) => b.text() === text)
  if (!found) throw new Error(`No "${text}" button`)
  return found
}

function level(wrapper: VueWrapper, access: ShareAccess) {
  return wrapper.get(`[data-access=${access}]`)
}

beforeEach(() => {
  vi.resetAllMocks()
  writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue()
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
})

enableAutoUnmount(afterEach)
afterEach(dismissAll)

describe('NoteSharing', () => {
  it('a private note offers both links', async () => {
    vi.mocked(apiClient.sharing.getNoteSharing).mockResolvedValue(nothing)
    const wrapper = await open()

    expect(apiClient.sharing.getNoteSharing).toHaveBeenCalledExactlyOnceWith('n1')
    expect(wrapper.findAll('button').map((b) => b.text())).toEqual([
      'Create view link',
      'Create edit link',
    ])
    expect(wrapper.text()).toContain('Only you can see this note.')
  })

  it.each([
    [ShareAccess.READ, 'Create view link', viewLink, 'can view the note'],
    [ShareAccess.WRITE, 'Create edit link', editLink, 'sign in or create an account'],
  ])('makes a %s link and copies it', async (access, label, made, about) => {
    vi.mocked(apiClient.sharing.getNoteSharing)
      .mockResolvedValueOnce(nothing)
      .mockResolvedValueOnce({ links: [made], members: [] })
    vi.mocked(apiClient.sharing.shareNote).mockResolvedValue(made)
    const wrapper = await open()

    await button(wrapper, label).trigger('click')
    await flushPromises()

    expect(apiClient.sharing.shareNote).toHaveBeenCalledExactlyOnceWith('n1', { access })
    const url = `${window.location.origin}${made.path}`
    expect(writeText).toHaveBeenCalledExactlyOnceWith(url)
    expect(level(wrapper, access).get('input').element.value).toBe(url)
    expect(level(wrapper, access).text()).toContain('Link copied.')
    expect(level(wrapper, access).text()).toContain(about)
  })

  it('shows the link to copy by hand when the clipboard fails', async () => {
    vi.mocked(apiClient.sharing.getNoteSharing).mockResolvedValue({
      links: [viewLink],
      members: [],
    })
    writeText.mockRejectedValue(new Error('denied'))
    const wrapper = await open()

    await button(wrapper, 'Copy').trigger('click')
    await flushPromises()

    expect(wrapper.text()).not.toContain('Link copied.')
    expect(wrapper.find('[role=alert]').exists()).toBe(false)
    expect(level(wrapper, ShareAccess.READ).get('input').element.value).toContain(viewLink.path)
  })

  it('turns a link off', async () => {
    vi.mocked(apiClient.sharing.getNoteSharing)
      .mockResolvedValueOnce({ links: [viewLink, editLink], members: [] })
      .mockResolvedValueOnce({ links: [viewLink], members: [] })
    const wrapper = await open()

    await button(wrapper, 'Turn off', `[data-access=${ShareAccess.WRITE}]`).trigger('click')
    await flushPromises()

    expect(apiClient.sharing.revokeShareLink).toHaveBeenCalledExactlyOnceWith('n1', 's-write')
    expect(button(wrapper, 'Create edit link').exists()).toBe(true)
  })

  it('lists and removes the people who can edit', async () => {
    vi.mocked(apiClient.sharing.getNoteSharing)
      .mockResolvedValueOnce({ links: [], members: [friend] })
      .mockResolvedValueOnce(nothing)
    const wrapper = await open()
    expect(wrapper.get('.members').text()).toContain('alice')

    await button(wrapper, 'Remove').trigger('click')
    await flushPromises()

    expect(apiClient.sharing.removeNoteMember).toHaveBeenCalledExactlyOnceWith('n1', 'm1')
    expect(wrapper.find('.members').exists()).toBe(false)
  })

  it('makes the note private once confirmed', async () => {
    vi.mocked(apiClient.sharing.getNoteSharing)
      .mockResolvedValueOnce({ links: [viewLink], members: [friend] })
      .mockResolvedValueOnce(nothing)
    const wrapper = await open()

    await button(wrapper, 'Make private').trigger('click')
    await flushPromises()
    expect(apiClient.sharing.makeNotePrivate).not.toHaveBeenCalled()
    await answerPopup(wrapper, 'Make private')
    await flushPromises()

    expect(apiClient.sharing.makeNotePrivate).toHaveBeenCalledExactlyOnceWith('n1')
    expect(wrapper.text()).toContain('Only you can see this note.')
  })

  it('keeps the note shared when making it private is cancelled', async () => {
    vi.mocked(apiClient.sharing.getNoteSharing).mockResolvedValue({
      links: [viewLink],
      members: [],
    })
    const wrapper = await open()

    await button(wrapper, 'Make private').trigger('click')
    await flushPromises()
    await answerPopup(wrapper, 'Cancel')
    await flushPromises()

    expect(apiClient.sharing.makeNotePrivate).not.toHaveBeenCalled()
  })

  it('says when a change fails', async () => {
    vi.mocked(apiClient.sharing.getNoteSharing).mockResolvedValue(nothing)
    vi.mocked(apiClient.sharing.shareNote).mockRejectedValue(apiError(500))
    const wrapper = await open()

    await button(wrapper, 'Create view link').trigger('click')
    await flushPromises()

    expect(wrapper.get('[role=alert]').text()).toBe("Couldn't make a link, try again.")
  })

  it('retries when the sharing cannot load', async () => {
    vi.mocked(apiClient.sharing.getNoteSharing)
      .mockRejectedValueOnce(apiError(500))
      .mockResolvedValueOnce(nothing)
    const wrapper = await open()
    expect(wrapper.get('[role=alert]').text()).toContain("Couldn't load")

    await button(wrapper, 'Retry').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('Only you can see this note.')
  })

  it('reloads when the note changes somewhere else, like someone joining', async () => {
    vi.mocked(apiClient.sharing.getNoteSharing)
      .mockResolvedValueOnce({ links: [editLink], members: [] })
      .mockResolvedValueOnce({ links: [editLink], members: [friend] })
    const wrapper = await open()

    emit({ type: 'note_changed', noteId: 'n2', version: 2, title: 'T' })
    await flushPromises()
    expect(apiClient.sharing.getNoteSharing).toHaveBeenCalledOnce()

    emit({ type: 'note_changed', noteId: 'n1', version: 2, title: 'T' })
    await flushPromises()
    expect(wrapper.get('.members').text()).toContain('alice')
  })
})
