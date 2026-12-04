<script setup lang="ts">
import { NoteAccess, type NoteModel } from '@/api'
import { apiClient } from '@/apiClient'
import { isApiError } from '@/apiErrors'
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import FancyButton from '@/components/FancyButton.vue'
import { confirmPopup } from '@/popup'
import { useNoteEvents } from '@/useNoteEvents'

const notes = ref<NoteModel[] | 'loading' | 'failed'>('loading')
const actionError = ref<string | null>(null)

const router = useRouter()

async function loadNotes() {
  // A reload after a delete keeps showing the list until it arrives
  if (notes.value === 'failed') notes.value = 'loading'
  try {
    notes.value = await apiClient.notes.listNotes()
  } catch {
    notes.value = 'failed'
  }
}

onMounted(loadNotes)
// Any change may show in the list: a title, the default, a new or shared note
useNoteEvents(loadNotes)

async function deleteNote(note: NoteModel) {
  if (!(await confirmPopup(`Do you want to delete "${note.title}"?`, 'Delete'))) {
    return
  }
  // The list may be reloading by now
  if (!Array.isArray(notes.value)) {
    return
  }
  actionError.value = null
  notes.value = notes.value.filter((n) => n.note_id !== note.note_id)
  try {
    await apiClient.notes.deleteNote(note.note_id)
  } catch (e) {
    // A 404 means it is gone already
    if (!isApiError(e, 404)) actionError.value = `Couldn't delete "${note.title}"`
  }
  await loadNotes()
}

async function setDefault(note: NoteModel) {
  if (!Array.isArray(notes.value)) {
    return
  }
  actionError.value = null
  notes.value = notes.value.map((n) => ({ ...n, is_default: n.note_id === note.note_id }))
  try {
    await apiClient.notes.setDefaultNote(note.note_id)
  } catch {
    actionError.value = `Couldn't make "${note.title}" the default`
  }
  await loadNotes()
}

async function createNote() {
  actionError.value = null
  try {
    const note = await apiClient.notes.createNote('')
    await router.push(`/notes/${note.note_id}`)
  } catch {
    actionError.value = "Couldn't create a note"
  }
}
</script>

<template>
  <p v-if="actionError" role="alert">{{ actionError }}</p>
  <p v-if="notes === 'failed'" role="alert">
    Couldn't load your notes
    <FancyButton @click="loadNotes">Retry</FancyButton>
  </p>
  <p v-else-if="notes === 'loading'">Loading...</p>
  <p v-else-if="notes.length === 0">
    <FancyButton @click="createNote">Create new note</FancyButton>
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
          <span v-if="note.access !== NoteAccess.OWNER" class="shared">(shared with you)</span>
        </td>
        <td>
          <FancyButton :to="`/notes/${note.note_id}`">Edit</FancyButton>
          <!-- Only the owner's to make default or delete -->
          <template v-if="note.access === NoteAccess.OWNER">
            <FancyButton :disabled="note.is_default" @click="() => setDefault(note)">
              Make default
            </FancyButton>
            <FancyButton @click="() => deleteNote(note)">Delete</FancyButton>
          </template>
        </td>
      </tr>
    </tbody>
  </table>
  <FancyButton @click="createNote">Create new note</FancyButton>
</template>

<style lang="css" scoped>
table {
  margin: 16px auto;
  width: 100%;
}

th:first-child {
  text-align: left;
}
th:last-child {
  text-align: right;
}

td:first-child {
  font-size: 120%;
}

td:last-child {
  display: flex;
  gap: 16px;
  align-items: center;
  justify-content: flex-end;
}

td {
  margin-block: 8px;
}

.shared {
  font-size: 80%;
  color: var(--color8);
}
</style>
