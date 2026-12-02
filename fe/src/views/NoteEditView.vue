<script setup lang="ts">
import type { NoteModel, ShareLinkModel } from '@/api'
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
// Sharing the open note, with the link it made last
type Share =
  | { state: 'idle' }
  | { state: 'sharing' }
  | { state: 'failed' }
  | ({ state: 'shared'; url: string; copied: boolean } & ShareLinkModel)
const share = ref<Share>({ state: 'idle' })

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
  share.value = { state: 'idle' }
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

async function shareNote() {
  if (note.value === null) return
  const noteId = note.value.note_id
  share.value = { state: 'sharing' }
  try {
    const link = await apiClient.notes.shareNote(noteId)
    // Another note opened meanwhile
    if (note.value?.note_id !== noteId) return
    // The path is the frontend's own page, whatever origin the backend has
    const url = window.location.origin + link.path
    let copied = false
    try {
      await navigator.clipboard.writeText(url)
      copied = true
    } catch {
      // No clipboard access, the link is shown to copy by hand
    }
    share.value = { state: 'shared', ...link, url, copied }
  } catch {
    // Another note opened meanwhile, it has its own state
    if (note.value?.note_id !== noteId) return
    share.value = { state: 'failed' }
  }
}

const shareExpiresAt = computed(() =>
  share.value.state === 'shared'
    ? new Date(share.value.expires_at).toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    : '',
)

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
      <FancyButton :disabled="share.state === 'sharing'" @click="shareNote">Share</FancyButton>
    </div>
    <p v-if="share.state === 'failed'" role="alert">Couldn't make a link, try again.</p>
    <div v-else-if="share.state === 'shared'" class="share" role="status">
      <!-- Only to copy by hand, when the clipboard can't be used -->
      <input
        v-if="!share.copied"
        :value="share.url"
        readonly
        aria-label="Link to the note"
        @focus="($event.target as HTMLInputElement).select()"
      />
      <p>
        {{ share.copied ? 'Link copied. ' : '' }}Anyone with this link can view the note until
        {{ shareExpiresAt }}.
      </p>
    </div>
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
.header {
  display: flex;
  gap: 16px;
  align-items: center;
  justify-content: space-between;
}

.share input {
  width: 100%;
  box-sizing: border-box;
  padding: 4px;
  font: inherit;
  color: var(--foreground);
  background-color: var(--background);
  border: 1px solid var(--color8);
}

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
