<script setup lang="ts">
import type { NoteModel } from '@/api'
import { apiClient } from '@/apiClient'
import { isApiError } from '@/apiErrors'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import NotFoundView from './NotFoundView.vue'
import FancyButton from '@/components/FancyButton.vue'
import { ask } from '@/popup'

const { id } = defineProps<{ id: string }>()
const note = ref<null | NoteModel>(null)
const loadState = ref<'loading' | 'ready' | 'not-found' | 'error'>('loading')
const noteContent = ref<string>('')
const saving = ref(false)
// The note as it is now on the server, after another edit beat ours
const conflict = ref<NoteModel | null>(null)
const saveError = ref<'deleted' | 'failed' | null>(null)

const unsaved = computed(() => note.value !== null && noteContent.value !== note.value.content)

async function getNote() {
  // Text of the note open before still goes to that note
  await save()
  closeConflictPopup()
  loadState.value = 'loading'
  conflict.value = null
  saveError.value = null
  try {
    note.value = await apiClient.notes.getNoteById(id)
  } catch (e) {
    // 422: the id is neither a UUID nor "default"
    loadState.value = isApiError(e, 404, 422) ? 'not-found' : 'error'
    return
  }
  noteContent.value = note.value.content
  loadState.value = 'ready'
}

// One save at a time, each sends the text as it is when it starts, so text
// typed during a save goes out right after it
let saves: Promise<void> = Promise.resolve()

function save(): Promise<void> {
  saves = saves.then(saveIfChanged)
  return saves
}

async function saveIfChanged() {
  if (note.value === null || conflict.value !== null || saveError.value === 'deleted') return
  const content = noteContent.value
  if (content === note.value.content) return
  saving.value = true
  try {
    note.value = await apiClient.notes.editNoteById(note.value.note_id, {
      content,
      base_version: note.value.version,
    })
    saveError.value = null
  } catch (e) {
    if (isApiError(e, 409)) {
      conflict.value = e.body.current
      // Not awaited: saves and loading another note don't wait for the answer
      askAboutConflict()
    } else if (isApiError(e, 404)) {
      saveError.value = 'deleted'
    } else {
      saveError.value = 'failed'
    }
  } finally {
    saving.value = false
  }
}

let conflictPopup: AbortController | null = null

function closeConflictPopup() {
  conflictPopup?.abort()
  conflictPopup = null
}

async function askAboutConflict() {
  closeConflictPopup()
  const popup = new AbortController()
  conflictPopup = popup
  const choice = await ask(
    'This note was changed somewhere else.',
    [
      { label: 'Load theirs', value: 'theirs' },
      { label: 'Keep mine', value: 'mine' },
    ],
    { signal: popup.signal },
  )
  if (conflictPopup === popup) conflictPopup = null
  if (choice === 'theirs') loadTheirs()
  else if (choice === 'mine') keepMine()
}

function loadTheirs() {
  note.value = conflict.value
  noteContent.value = conflict.value!.content
  conflict.value = null
}

function keepMine() {
  note.value = conflict.value
  conflict.value = null
  save()
}

function warnBeforeClosing(event: BeforeUnloadEvent) {
  if (unsaved.value) event.preventDefault()
}

watch(() => id, getNote, { immediate: true })

onMounted(() => window.addEventListener('beforeunload', warnBeforeClosing))

onUnmounted(() => {
  window.removeEventListener('beforeunload', warnBeforeClosing)
  closeConflictPopup()
  save()
})
</script>

<template>
  <p v-if="loadState === 'loading'">Loading...</p>
  <NotFoundView v-else-if="loadState === 'not-found'" message="This note doesn't exist" />
  <p v-else-if="loadState === 'error'" class="actions" role="alert">
    Couldn't load the note
    <FancyButton @click="getNote">Retry</FancyButton>
  </p>
  <template v-else-if="note">
    <h2>{{ note.title }}</h2>
    <div v-if="conflict" class="actions" role="alert">
      This note was changed somewhere else, it is not saved.
      <FancyButton @click="askAboutConflict">Resolve</FancyButton>
    </div>
    <p v-else-if="saveError === 'deleted'" role="alert">
      This note was deleted, your text is not saved.
    </p>
    <p v-else-if="saveError === 'failed'" role="alert">
      Couldn't save, it is tried again when you type.
    </p>
    <textarea v-model="noteContent" v-debounce:2s="save" :readonly="saveError === 'deleted'" />
    <p v-if="saving">Saving...</p>
    <p v-else-if="unsaved && !conflict && saveError === null">Unsaved changes</p>
  </template>
</template>

<style lang="css" scoped>
.actions {
  display: flex;
  gap: 16px;
  align-items: center;
}

textarea {
  width: 100%;
  min-height: 400px;
  outline: none;
  border: none;
  background-color: var(--background);
  color: var(--foreground);
}
</style>
