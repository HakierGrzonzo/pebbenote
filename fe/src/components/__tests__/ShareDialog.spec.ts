import { afterEach, describe, expect, it } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import NoteSharing from '../NoteSharing.vue'
import ShareDialog from '../ShareDialog.vue'

function open() {
  return mount(ShareDialog, {
    props: { noteId: 'n1' },
    global: { stubs: ['NoteSharing'] },
  })
}

enableAutoUnmount(afterEach)

describe('ShareDialog', () => {
  it('opens as a modal with the sharing of the note', () => {
    const wrapper = open()
    expect(wrapper.get<HTMLDialogElement>('dialog').element.open).toBe(true)
    expect(wrapper.getComponent(NoteSharing).props('noteId')).toBe('n1')
  })

  it('closes with the Close button', async () => {
    const wrapper = open()
    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(wrapper.find('dialog[open]').exists()).toBe(false)
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('closes with Escape', async () => {
    const wrapper = open()
    wrapper.get<HTMLDialogElement>('dialog').element.close()
    await flushPromises()
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('closes with a click on the backdrop, not on its content', async () => {
    const wrapper = open()
    await wrapper.get('.content').trigger('click')
    await flushPromises()
    expect(wrapper.emitted('close')).toBeUndefined()

    await wrapper.get('dialog').trigger('click')
    await flushPromises()
    expect(wrapper.emitted('close')).toHaveLength(1)
  })
})
