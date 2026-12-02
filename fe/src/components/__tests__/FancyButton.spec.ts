import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import FancyButton from '../FancyButton.vue'

describe('FancyButton', () => {
  it('is a button that passes clicks on', async () => {
    let clicked = 0
    const wrapper = mount(FancyButton, {
      slots: { default: 'Save' },
      attrs: { onClick: () => clicked++ },
    })
    const button = wrapper.get('button')
    expect(button.attributes('type')).toBe('button')
    expect(button.text()).toBe('Save')
    await button.trigger('click')
    expect(clicked).toBe(1)
  })

  it('does not pass clicks on when disabled', async () => {
    let clicked = 0
    const wrapper = mount(FancyButton, {
      slots: { default: 'Save' },
      attrs: { disabled: true, onClick: () => clicked++ },
    })
    const button = wrapper.get('button')
    expect(button.attributes('disabled')).toBeDefined()
    await button.trigger('click')
    expect(clicked).toBe(0)
  })

  it('is a link with `to`', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/:any(.*)*', component: { template: '<p />' } }],
    })
    const wrapper = mount(FancyButton, {
      props: { to: '/notes/n1' },
      slots: { default: 'Edit' },
      global: { plugins: [router] },
    })
    expect(wrapper.find('button').exists()).toBe(false)
    expect(wrapper.get('a').attributes('href')).toBe('/notes/n1')
    expect(wrapper.get('a').text()).toBe('Edit')
  })
})
