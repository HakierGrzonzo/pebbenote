import { afterEach, describe, expect, it } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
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
    expect(wrapper.find('[role=dialog]').exists()).toBe(false)
  })

  it('shows the popup and answers with the button clicked', async () => {
    const wrapper = mount(PopupHost, { attachTo: document.body })
    const result = ask('Changed somewhere else', buttons)
    await nextTick()
    const dialog = wrapper.get('[role=dialog]')
    expect(dialog.text()).toContain('Changed somewhere else')
    expect(dialog.findAll('button').map((b) => b.text())).toEqual(['Load theirs', 'Keep mine'])
    await nextTick()
    expect(document.activeElement).toBe(dialog.get('button').element)

    await answerPopup(wrapper, 'Keep mine')
    expect(await result).toBe('mine')
    expect(wrapper.find('[role=dialog]').exists()).toBe(false)
  })

  it('is dismissed with Escape', async () => {
    const wrapper = mount(PopupHost)
    const result = ask('Sure?', buttons)
    await nextTick()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(await result).toBeNull()
    await nextTick()
    expect(wrapper.find('[role=dialog]').exists()).toBe(false)
  })

  it('is dismissed by a click next to it', async () => {
    const wrapper = mount(PopupHost)
    const result = ask('Sure?', buttons)
    await nextTick()
    await wrapper.get('[role=dialog]').trigger('click')
    expect(wrapper.find('[role=dialog]').exists()).toBe(true)
    await wrapper.get('.backdrop').trigger('click')
    expect(await result).toBeNull()
  })
})
