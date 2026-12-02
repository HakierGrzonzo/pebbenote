import { afterEach, describe, expect, it } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { ask, dismissAll } from '@/popup'
import PopupHost from '../PopupHost.vue'
import { answerPopup } from '@/__tests__/withPopups'

enableAutoUnmount(afterEach)
afterEach(dismissAll)

const buttons = [
  { label: 'Load theirs', value: 'theirs' },
  { label: 'Keep mine', value: 'mine' },
]

describe('PopupHost', () => {
  it('shows nothing without a popup', () => {
    const wrapper = mount(PopupHost)
    expect(wrapper.find('dialog[open]').exists()).toBe(false)
  })

  it('shows the popup and answers with the button clicked', async () => {
    const wrapper = mount(PopupHost)
    const result = ask('Changed somewhere else', buttons)
    await nextTick()
    const dialog = wrapper.get('dialog[open]')
    expect(dialog.text()).toContain('Changed somewhere else')
    expect(dialog.findAll('button').map((b) => b.text())).toEqual(['Load theirs', 'Keep mine'])

    await answerPopup(wrapper, 'Keep mine')
    expect(await result).toBe('mine')
    expect(wrapper.find('dialog[open]').exists()).toBe(false)
  })

  it('shows the next popup after an answer', async () => {
    const wrapper = mount(PopupHost)
    const first = ask('First', buttons)
    const second = ask('Second', buttons)
    await nextTick()
    await answerPopup(wrapper, 'Keep mine')
    await flushPromises()
    expect(await first).toBe('mine')
    expect(wrapper.get('dialog[open]').text()).toContain('Second')
    await answerPopup(wrapper, 'Load theirs')
    expect(await second).toBe('theirs')
  })

  it('is dismissed when the browser closes it (Escape)', async () => {
    const wrapper = mount(PopupHost)
    const result = ask('Sure?', buttons)
    await nextTick()
    wrapper.get<HTMLDialogElement>('dialog').element.close()
    expect(await result).toBeNull()
    await nextTick()
    expect(wrapper.find('dialog[open]').exists()).toBe(false)
  })

  it('is dismissed by a click on the backdrop', async () => {
    const wrapper = mount(PopupHost)
    const result = ask('Sure?', buttons)
    await nextTick()
    await wrapper.get('.popup').trigger('click')
    await flushPromises()
    expect(wrapper.find('dialog[open]').exists()).toBe(true)
    await wrapper.get('dialog').trigger('click')
    expect(await result).toBeNull()
  })
})
