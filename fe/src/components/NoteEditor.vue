<script setup lang="ts">
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { markdown } from '@codemirror/lang-markdown'
import { defaultHighlightStyle, indentUnit, syntaxHighlighting } from '@codemirror/language'
import {
  Annotation,
  Compartment,
  EditorState,
  Prec,
  Transaction,
  type StateCommand,
} from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { onMounted, onUnmounted, useTemplateRef, watch } from 'vue'

// Edits a note, a markdown list with entries nested by four spaces: Enter
// continues the list, Tab and Shift+Tab nest, Backspace after "- " undoes it
const { readonly = false } = defineProps<{ readonly?: boolean }>()
const content = defineModel<string>({ required: true })

// Marks a text set from outside, which isn't sent back
const external = Annotation.define<boolean>()
const editable = new Compartment()
const parent = useTemplateRef('parent')
let view: EditorView | null = null

// With the cursor right after the "- " of an entry, takes it a level out, or
// drops the marker at the top. Backspace there, and Enter on an empty entry,
// where the markdown keymap would leave a two space indent or a loose list.
function outdentAtMarker(onlyEmpty: boolean): StateCommand {
  return ({ state, dispatch }) => {
    const { empty, head } = state.selection.main
    if (!empty) return false
    const line = state.doc.lineAt(head)
    const marker = /^( *)- /.exec(line.text)
    if (marker === null || head !== line.from + marker[0].length) return false
    if (onlyEmpty && head !== line.to) return false
    const indent = marker[1]!.length
    const to = line.from + (indent > 0 ? Math.min(indent, 4) : 2)
    dispatch(
      state.update({
        changes: { from: line.from, to },
        scrollIntoView: true,
        userEvent: 'delete',
      }),
    )
    return true
  }
}

function editableBy(readonly: boolean) {
  return [EditorState.readOnly.of(readonly), EditorView.editable.of(!readonly)]
}

// Some commands, like the list Enter, don't check read only themselves
const keepReadOnly = EditorState.transactionFilter.of((tr) =>
  tr.docChanged && tr.startState.readOnly && !tr.annotation(external) ? [] : tr,
)

onMounted(() => {
  view = new EditorView({
    parent: parent.value!,
    state: EditorState.create({
      doc: content.value,
      extensions: [
        Prec.high(
          keymap.of([
            { key: 'Enter', run: outdentAtMarker(true) },
            { key: 'Backspace', run: outdentAtMarker(false) },
          ]),
        ),
        // Its keymap goes before the default one: Enter continues the list
        markdown(),
        indentUnit.of('    '),
        EditorState.tabSize.of(4),
        history(),
        keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap]),
        syntaxHighlighting(defaultHighlightStyle),
        EditorView.lineWrapping,
        editable.of(editableBy(readonly)),
        keepReadOnly,
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return
          if (update.transactions.some((tr) => tr.annotation(external))) return
          content.value = update.state.doc.toString()
        }),
        EditorView.theme({
          '&': {
            minHeight: '400px',
            backgroundColor: 'var(--background)',
            color: 'var(--foreground)',
          },
          '&.cm-focused': { outline: 'none' },
          '.cm-content': { caretColor: 'var(--foreground)', fontFamily: 'monospace' },
        }),
      ],
    }),
  })
})

watch(content, (text) => {
  if (view === null || text === view.state.doc.toString()) return
  const head = Math.min(view.state.selection.main.head, text.length)
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: text },
    selection: { anchor: head },
    annotations: [external.of(true), Transaction.addToHistory.of(false)],
  })
})

watch(
  () => readonly,
  (readonly) => view?.dispatch({ effects: editable.reconfigure(editableBy(readonly)) }),
)

onUnmounted(() => view?.destroy())
</script>

<template>
  <div ref="parent" class="noteEditor" />
</template>
