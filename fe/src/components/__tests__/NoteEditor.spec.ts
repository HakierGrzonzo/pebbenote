import { afterEach, describe, expect, it } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { EditorView, runScopeHandlers } from '@codemirror/view'
import NoteEditor from '../NoteEditor.vue'

enableAutoUnmount(afterEach)

// `|` marks the cursor, or the ends of the selection when there are two
function open(text: string, props: { readonly?: boolean } = {}) {
  const [anchor, head = anchor] = [...text.matchAll(/\|/g)].map((m, i) => m.index! - i)
  const doc = text.replace(/\|/g, '')
  const wrapper = mount(NoteEditor, {
    props: {
      modelValue: doc,
      'onUpdate:modelValue': (value: string) => wrapper.setProps({ modelValue: value }),
      ...props,
    },
    attachTo: document.body,
  })
  const view = EditorView.findFromDOM(wrapper.get('.cm-editor').element as HTMLElement)!
  if (anchor !== undefined) view.dispatch({ selection: { anchor, head } })
  return { wrapper, view }
}

function press(view: EditorView, key: string, modifiers: KeyboardEventInit = {}) {
  return runScopeHandlers(view, new KeyboardEvent('keydown', { key, ...modifiers }), 'editor')
}

function shown(view: EditorView) {
  const { from, to } = view.state.selection.main
  const doc = view.state.doc.toString()
  if (from === to) return doc.slice(0, from) + '|' + doc.slice(from)
  return doc.slice(0, from) + '|' + doc.slice(from, to) + '|' + doc.slice(to)
}

describe('NoteEditor', () => {
  it('shows the text', () => {
    const { view } = open('- milk')
    expect(view.state.doc.toString()).toBe('- milk')
  })

  it.each([
    ['continues the list', '- milk|', '- milk\n- |'],
    ['continues a nested entry', '- milk\n    - oat|', '- milk\n    - oat\n    - |'],
    ['moves an empty nested entry out', '- milk\n    - |', '- milk\n- |'],
    ['ends the list on an empty entry', '- milk\n- |', '- milk\n|'],
  ])('Enter %s', (_, before, after) => {
    const { view } = open(before)
    expect(press(view, 'Enter')).toBe(true)
    expect(shown(view)).toBe(after)
  })

  it('nests the entry with Tab', () => {
    const { view } = open('- milk\n- oat|')
    expect(press(view, 'Tab')).toBe(true)
    expect(shown(view)).toBe('- milk\n    - oat|')
  })

  it('moves the entry out with Shift+Tab', () => {
    const { view } = open('- milk\n    - oat|')
    expect(press(view, 'Tab', { shiftKey: true })).toBe(true)
    expect(shown(view)).toBe('- milk\n- oat|')
  })

  it('nests every selected entry', () => {
    const { view } = open('- milk\n- o|at\n- so|y')
    press(view, 'Tab')
    expect(view.state.doc.toString()).toBe('- milk\n    - oat\n    - soy')
  })

  it.each([
    ['moves a nested entry out', '- milk\n    - |oat', '- milk\n- |oat'],
    ['drops the marker of a top entry', '- milk\n- |oat', '- milk\n|oat'],
    ['deletes a character elsewhere', '- milk\n    - oa|t', '- milk\n    - o|t'],
  ])('Backspace %s', (_, before, after) => {
    const { view } = open(before)
    expect(press(view, 'Backspace')).toBe(true)
    expect(shown(view)).toBe(after)
  })

  it('sends typed text', () => {
    const { wrapper, view } = open('- milk|')
    view.dispatch(view.state.replaceSelection(', eggs'))
    expect(wrapper.emitted('update:modelValue')).toEqual([['- milk, eggs']])
  })

  it('shows text set from outside without sending it back', async () => {
    const { wrapper, view } = open('- milk|')
    await wrapper.setProps({ modelValue: '- egg' })
    expect(shown(view)).toBe('- egg|')
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
  })

  it('cannot be edited when read only', async () => {
    const { wrapper, view } = open('- milk|', { readonly: true })
    expect(view.state.readOnly).toBe(true)
    expect(wrapper.get('.cm-content').attributes('contenteditable')).toBe('false')
    press(view, 'Enter')
    press(view, 'Backspace')
    expect(view.state.doc.toString()).toBe('- milk')

    await wrapper.setProps({ readonly: false })
    expect(wrapper.get('.cm-content').attributes('contenteditable')).toBe('true')
    press(view, 'Enter')
    expect(view.state.doc.toString()).toBe('- milk\n- ')
  })

  it('does not undo across a text set from outside', async () => {
    const { wrapper, view } = open('- milk|')
    view.dispatch(view.state.replaceSelection(', eggs'))
    await wrapper.setProps({ modelValue: '- egg, bread' })
    press(view, 'z', { ctrlKey: true })
    expect(view.state.doc.toString()).toBe('- egg, bread')

    view.dispatch(view.state.replaceSelection('s'))
    press(view, 'z', { ctrlKey: true })
    expect(view.state.doc.toString()).toBe('- egg, bread')
  })
})
