<script setup lang="ts">
import type { NoteModel } from '@/api'
import { apiClient } from '@/apiClient'
import { isApiError } from '@/apiErrors'
import { onUnmounted, ref, watch } from 'vue'
import NotFoundView from './NotFoundView.vue'

const { id } = defineProps<{ id: string }>()
const note = ref<null | NoteModel>(null)
const loadState = ref<'loading' | 'ready' | 'not-found' | 'error'>('loading')

async function getNote() {
  loadState.value = 'loading'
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

watch(() => id, getNote, { immediate: true })

const noteContent = ref<string>('')
const saving = ref<'saving' | 'saved'>('saved')
// The note as it is now on the server, after another edit beat ours
const conflict = ref<NoteModel | null>(null)
const saveError = ref<'deleted' | 'failed' | null>(null)

async function saveNote(newContent: string) {
  if (note.value === null || conflict.value !== null || saveError.value === 'deleted') return
  saving.value = 'saving'
  try {
    note.value = await apiClient.notes.editNoteById(id, {
      content: newContent,
      base_version: note.value.version,
    })
    saveError.value = null
  } catch (e) {
    if (isApiError(e, 409)) {
      conflict.value = e.body.current
    } else if (isApiError(e, 404)) {
      saveError.value = 'deleted'
    } else {
      saveError.value = 'failed'
    }
  } finally {
    saving.value = 'saved'
  }
}

function loadTheirs() {
  note.value = conflict.value
  noteContent.value = conflict.value!.content
  conflict.value = null
}

function keepMine() {
  note.value = conflict.value
  conflict.value = null
  saveNote(noteContent.value)
}

onUnmounted(() => {
  if (saving.value === 'saved' && noteContent.value !== note.value?.content) {
    saveNote(noteContent.value)
  }
})
</script>

<template>
  <p v-if="loadState === 'loading'">Loading...</p>
  <NotFoundView v-else-if="loadState === 'not-found'" message="This note doesn't exist" />
  <p v-else-if="loadState === 'error'" role="alert">
    Couldn't load the note
    <button type="button" @click="getNote">Retry</button>
  </p>
  <template v-else-if="note">
    <h2>{{ note.title }}</h2>
    <div v-if="conflict" role="alert">
      This note was changed somewhere else.
      <button type="button" @click="loadTheirs">Load theirs</button>
      <button type="button" @click="keepMine">Keep mine</button>
    </div>
    <p v-else-if="saveError === 'deleted'" role="alert">
      This note was deleted, your text is not saved.
    </p>
    <p v-else-if="saveError === 'failed'" role="alert">
      Couldn't save, it is tried again when you type.
    </p>
    <textarea v-model="noteContent" v-debounce:2s="saveNote" :readonly="saveError === 'deleted'" />
    <p v-if="saving === 'saving'">Saving...</p>
  </template>
</template>

<style lang="css" scoped>
textarea {
  width: 100%;
  min-height: 400px;
  outline: none;
  border: none;
  background-color: var(--background);
  color: var(--foreground);
}
</style>
