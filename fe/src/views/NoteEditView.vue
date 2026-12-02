<script setup lang="ts">
import type { NoteModel } from '@/api'
import { apiClient } from '@/apiClient'
import { onMounted, onUnmounted, ref } from 'vue'

const { id } = defineProps<{ id: string }>()
const note = ref<null | NoteModel>(null)

async function getNote() {
  note.value = await apiClient.notes.getNoteById(id)
  noteContent.value = note.value.content
}

onMounted(getNote)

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
  <p v-if="note === null">Loading...</p>
  <template v-else>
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
