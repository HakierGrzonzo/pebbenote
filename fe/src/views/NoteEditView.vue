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

async function saveNote(newContent: string) {
  saving.value = 'saving'
  const newNote = await apiClient.notes.editNoteById(id, {
    content: newContent,
  })
  note.value = newNote
  saving.value = 'saved'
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
    <textarea v-model="noteContent" v-debounce:2s="saveNote" />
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
