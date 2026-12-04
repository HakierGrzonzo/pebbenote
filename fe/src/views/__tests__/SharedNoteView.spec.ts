import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { ShareAccess, type SharedNoteModel } from '@/api'
import { publicApiClient } from '@/apiClient'
import { apiError } from '@/__tests__/apiError'
import SharedNoteView from '../SharedNoteView.vue'
import { emit, invalidateLink, shareTokens } from '@/__tests__/fakeNoteEvents'

vi.mock('@/useNoteEvents', () => import('@/__tests__/fakeNoteEvents'))

vi.mock('@/apiClient', () => ({
  publicApiClient: {
    sharing: {
      getSharedNote: vi.fn<typeof publicApiClient.sharing.getSharedNote>(),
    },
  },
}))

const note: SharedNoteModel = {
  title: 'Shopping list',
  content: 'Groceries\n- milk\n  - oat',
  updated_at: '2026-03-04T05:06:07.123456Z',
  access: ShareAccess.READ,
}

async function open() {
  const wrapper = mount(SharedNoteView, {
    props: { token: 't1' },
    global: { stubs: { RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } },
  })
  await flushPromises()
  return wrapper
}

enableAutoUnmount(afterEach)

beforeEach(() => {
  vi.resetAllMocks()
  document.title = 'PebbeNote'
})

describe('SharedNoteView', () => {
  it('shows the note', async () => {
    vi.mocked(publicApiClient.sharing.getSharedNote).mockResolvedValue(note)
    const wrapper = await open()

    expect(publicApiClient.sharing.getSharedNote).toHaveBeenCalledExactlyOnceWith('t1')
    expect(wrapper.get('h1').text()).toBe('Shopping list')
    expect(wrapper.get('.content').element.textContent).toBe('Groceries\n- milk\n  - oat')
    expect(wrapper.get('footer').text()).toBe('Last updated 2026-03-04 05:06 UTC')
    expect(document.title).toBe('Shopping list')
  })

  it('a view link offers no editing', async () => {
    vi.mocked(publicApiClient.sharing.getSharedNote).mockResolvedValue(note)
    const wrapper = await open()

    expect(wrapper.find('.join').exists()).toBe(false)
  })

  it('an edit link leads to signing in and joining', async () => {
    vi.mocked(publicApiClient.sharing.getSharedNote).mockResolvedValue({
      ...note,
      access: ShareAccess.WRITE,
    })
    const wrapper = await open()

    expect(wrapper.get('.join').text()).toContain('You were invited to edit this note.')
    expect(wrapper.get('.join a').attributes('href')).toBe('/shared/t1/join')
  })

  it('restores the page title when it goes', async () => {
    vi.mocked(publicApiClient.sharing.getSharedNote).mockResolvedValue(note)
    const wrapper = await open()
    wrapper.unmount()
    expect(document.title).toBe('PebbeNote')
  })

  it('shows HTML in the note as text', async () => {
    vi.mocked(publicApiClient.sharing.getSharedNote).mockResolvedValue({
      ...note,
      title: '<b>bold</b>',
      content: '<script>alert(1)</script>',
    })
    const wrapper = await open()

    expect(wrapper.get('h1').text()).toBe('<b>bold</b>')
    expect(wrapper.find('script').exists()).toBe(false)
    expect(wrapper.get('.content').text()).toBe('<script>alert(1)</script>')
  })

  it.each([404, 422])('says the link is unavailable on %i', async (status) => {
    vi.mocked(publicApiClient.sharing.getSharedNote).mockRejectedValue(apiError(status))
    const wrapper = await open()

    expect(wrapper.get('h1').text()).toBe('Note unavailable')
    expect(wrapper.text()).toContain('This link was turned off or the note is no longer available.')
    expect(wrapper.find('button').exists()).toBe(false)
  })

  it('retries when the note could not be loaded', async () => {
    vi.mocked(publicApiClient.sharing.getSharedNote)
      .mockRejectedValueOnce(apiError(500))
      .mockResolvedValueOnce(note)
    const wrapper = await open()

    expect(wrapper.get('[role=alert]').text()).toContain("Couldn't load the note")
    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('Shopping list')
  })

  it('listens for changes with the token of the link', async () => {
    shareTokens.length = 0
    vi.mocked(publicApiClient.sharing.getSharedNote).mockResolvedValue(note)
    await open()
    expect(shareTokens).toEqual(['t1'])
  })

  it('shows a change without loading in between', async () => {
    vi.mocked(publicApiClient.sharing.getSharedNote).mockResolvedValue(note)
    const wrapper = await open()

    vi.mocked(publicApiClient.sharing.getSharedNote).mockResolvedValue({
      ...note,
      content: 'Groceries\n- bread',
    })
    emit({ type: 'note_changed', noteId: 'n1', version: 2, title: 'T' })
    expect(wrapper.text()).not.toContain('Loading...')
    await flushPromises()
    expect(wrapper.get('.content').element.textContent).toBe('Groceries\n- bread')
  })

  it('keeps the note when a change can not be loaded', async () => {
    vi.mocked(publicApiClient.sharing.getSharedNote).mockResolvedValue(note)
    const wrapper = await open()
    vi.mocked(publicApiClient.sharing.getSharedNote).mockRejectedValue(apiError(500))
    emit({ type: 'all' })
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('Shopping list')
  })

  it('says the link is unavailable once it is turned off', async () => {
    vi.mocked(publicApiClient.sharing.getSharedNote).mockResolvedValue(note)
    const wrapper = await open()
    invalidateLink()
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('Note unavailable')
  })
})
