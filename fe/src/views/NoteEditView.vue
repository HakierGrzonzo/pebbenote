<script setup lang="ts">
import { NoteAccess, type NoteModel } from '@/api'
import { apiClient } from '@/apiClient'
import { isApiError } from '@/apiErrors'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import NotFoundView from './NotFoundView.vue'
import FancyButton from '@/components/FancyButton.vue'
import NoteEditor from '@/components/NoteEditor.vue'
import ShareDialog from '@/components/ShareDialog.vue'
import { ask } from '@/popup'
import { useNoteEvents } from '@/useNoteEvents'
import { useDebounce } from 'vue-debounce'

const { id } = defineProps<{ id: string }>()
const note = ref<null | NoteModel>(null)
const loadState = ref<'loading' | 'ready' | 'not-found' | 'error'>('loading')
const noteContent = ref<string>('')
const saving = ref(false)
// The note as it is now on the server, after another edit beat ours
const conflict = ref<NoteModel | null>(null)
const saveError = ref<'deleted' | 'failed' | null>(null)
// Whether the owner has the sharing of the open note shown
const sharingShown = ref(false)

// Aborted when another note opens or the view goes, closing its popups
let shown = new AbortController()

const unsaved = computed(() => note.value !== null && noteContent.value !== note.value.content)

async function getNote() {
  // Text of the note open before still goes to that note
  await save()
  shown.abort()
  shown = new AbortController()
  loadState.value = 'loading'
  conflict.value = null
  saveError.value = null
  sharingShown.value = false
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
// typed during a save goes out right after it. Reloads after a change
// elsewhere wait in the same line, so they never take a save for theirs.
let saves: Promise<void> = Promise.resolve()

function save(): Promise<void> {
  saves = saves.then(saveIfChanged)
  return saves
}

// Saves 2 seconds after typing stops, dropped when the view goes
const saveSoon = useDebounce(save, '2s')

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

// The note changed somewhere else, like a dictation on the watch. Without an
// event anything shown may have.
function reload(event?: { version: number; title: string }): Promise<void> {
  saves = saves.then(() => reloadNote(event))
  return saves
}

async function reloadNote(event?: { version: number; title: string }) {
  const current = note.value
  if (current === null || saveError.value === 'deleted') return
  // A text we have, like the echo of our own save, which was ahead of it in
  // the line. The title is made after the text, it comes with the event.
  if (event !== undefined && event.version <= current.version) {
    if (event.title !== current.title) note.value = { ...current, title: event.title }
    return
  }
  let fetched: NoteModel
  try {
    fetched = await apiClient.notes.getNoteById(current.note_id)
  } catch (e) {
    // Other failures wait for the next change
    if (isApiError(e, 404) && note.value === current) saveError.value = 'deleted'
    return
  }
  // Another note was opened meanwhile, or the change is older than ours
  if (note.value !== current || fetched.version < current.version) return
  if (conflict.value !== null) {
    // Loading theirs loads the latest
    if (fetched.version >= conflict.value.version) conflict.value = fetched
    return
  }
  if (fetched.version === current.version || !unsaved.value) {
    // The same text with a new title, or nothing typed that it would replace
    if (!unsaved.value) noteContent.value = fetched.content
    note.value = fetched
    return
  }
  // Saving now would replace their text: the same choice as a failed save
  conflict.value = fetched
  askAboutConflict()
}

useNoteEvents((event) => {
  if (event.type === 'all') reload()
  else if (event.noteId === note.value?.note_id) reload(event)
})

async function askAboutConflict() {
  const choice = await ask(
    'This note was changed somewhere else.',
    [
      { label: 'Load theirs', value: 'theirs' },
      { label: 'Keep mine', value: 'mine' },
    ],
    { signal: shown.signal },
  )
  if (choice === null || conflict.value === null) return
  note.value = conflict.value
  conflict.value = null
  if (choice === 'theirs') noteContent.value = note.value.content
  else save()
}

function warnBeforeClosing(event: BeforeUnloadEvent) {
  if (unsaved.value) event.preventDefault()
}

watch(() => id, getNote, { immediate: true })

onMounted(() => window.addEventListener('beforeunload', warnBeforeClosing))

onUnmounted(() => {
  window.removeEventListener('beforeunload', warnBeforeClosing)
  shown.abort()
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
    <div class="header">
      <h2>{{ note.title || 'Untitled note' }}</h2>
      <FancyButton
        v-if="note.access === NoteAccess.OWNER"
        aria-haspopup="dialog"
        @click="sharingShown = true"
      >
        Share
      </FancyButton>
      <span v-else class="shared">Shared with you</span>
    </div>
    <ShareDialog
      v-if="sharingShown && note.access === NoteAccess.OWNER"
      :key="note.note_id"
      :note-id="note.note_id"
      @close="sharingShown = false"
    />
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
    <NoteEditor
      v-model="noteContent"
      :readonly="saveError === 'deleted'"
      @update:model-value="saveSoon()"
    />
    <p v-if="saving">Saving...</p>
    <p v-else-if="unsaved && !conflict && saveError === null">Unsaved changes</p>
  </template>
</template>

<style lang="css" scoped>
.header {
  display: flex;
  gap: 16px;
  align-items: center;
  justify-content: space-between;
}

.shared {
  color: var(--color8);
}

.actions {
  display: flex;
  gap: 16px;
  align-items: center;
}
</style>
