<script setup lang="ts">
import type { NoteModel } from '@/api'
import { apiClient } from '@/apiClient'
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'

const notes = ref<NoteModel[] | null>(null)

const router = useRouter()

onMounted(async () => {
  notes.value = await apiClient.notes.listNotes()
})

async function deleteNote(note: NoteModel) {
  if (notes.value === null) {
    return
  }
  const result = confirm(`Do you want to delete "${note.title}"`)
  if (result === false) {
    return
  }
  notes.value = notes.value.filter((n) => n.note_id !== note.note_id)
  await apiClient.notes.deleteNote(note.note_id)
  notes.value = await apiClient.notes.listNotes()
}

async function createNote() {
  const note = await apiClient.notes.createNote('')
  router.push(`/notes/${note.note_id}`)
}
</script>

<template>
  <p v-if="notes === null">Loading...</p>
  <p v-else-if="notes.length === 0">
    <button class="fancyButton" @click="createNote">Create new note</button>
  </p>
  <table v-else>
    <thead>
      <tr>
        <th>Title</th>
        <th>Actions</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="note in notes" :key="note.note_id">
        <td>
          {{ note.title }}
          <span v-if="note.is_default" title="This note is the default">*</span>
        </td>
        <td>
          <RouterLink class="fancyButton" :to="`/notes/${note.note_id}`"> Edit </RouterLink>
          <button class="fancyButton" @click="() => deleteNote(note)">Delete</button>
        </td>
      </tr>
      <tr>
        <td />
        <td>
          <button class="fancyButton" @click="createNote">Create new note</button>
        </td>
      </tr>
    </tbody>
  </table>
</template>

<style lang="css" scoped>
table {
  margin: 16px auto;
  min-width: 400px;
}

th:first-child {
  text-align: left;
}

td:first-child {
  font-size: 120%;
}

td:last-child {
  display: flex;
  gap: 16px;
  align-items: center;
  justify-content: center;
}

.fancyButton {
  color: var(--foreground);
  padding: 4px;
  background-color: var(--color2);
  border: 1px solid var(--color2);
  text-decoration: none;
  font: inherit;
  cursor: pointer;
  position: relative;
  top: 0;
  left: 0;
  transition: all 200ms ease-in-out;
  &:hover {
    background-color: var(--background);
    border-color: var(--color3);
    top: -3px;
    left: -5px;
    box-shadow: 5px 3px 0px var(--color3);
  }
}
</style>
