<script setup lang="ts">
import { ShareAccess, type SharedNoteModel } from '@/api'
import { publicApiClient } from '@/apiClient'
import { isApiError } from '@/apiErrors'
import FancyButton from '@/components/FancyButton.vue'
import { useSharedNoteEvents } from '@/useNoteEvents'
import { computed, onUnmounted, ref, watch } from 'vue'

const { token } = defineProps<{ token: string }>()
const note = ref<SharedNoteModel | null>(null)
const loadState = ref<'loading' | 'ready' | 'unavailable' | 'error'>('loading')

const pageTitle = document.title

// In UTC, the same for whoever the link is sent to
const updatedAt = computed(() =>
  note.value ? new Date(note.value.updated_at).toISOString().slice(0, 16).replace('T', ' ') : '',
)

async function getNote() {
  loadState.value = 'loading'
  try {
    note.value = await publicApiClient.sharing.getSharedNote(token)
  } catch (e) {
    // The same whatever is wrong with the link: made up, turned off or note gone
    loadState.value = isApiError(e, 404, 422) ? 'unavailable' : 'error'
    return
  }
  document.title = note.value.title
  loadState.value = 'ready'
}

// Shows a change without a Loading... in between, a failure waits for the next
async function reload() {
  if (loadState.value !== 'ready') return
  try {
    note.value = await publicApiClient.sharing.getSharedNote(token)
  } catch (e) {
    if (isApiError(e, 404, 422)) loadState.value = 'unavailable'
    return
  }
  document.title = note.value.title
}

watch(() => token, getNote, { immediate: true })

useSharedNoteEvents(
  () => token,
  reload,
  () => {
    loadState.value = 'unavailable'
  },
)

onUnmounted(() => {
  document.title = pageTitle
})
</script>

<template>
  <main>
    <p v-if="loadState === 'loading'">Loading...</p>
    <template v-else-if="loadState === 'unavailable'">
      <h1>Note unavailable</h1>
      <p>This link was turned off or the note is no longer available.</p>
    </template>
    <p v-else-if="loadState === 'error'" class="actions" role="alert">
      Couldn't load the note
      <FancyButton @click="getNote">Retry</FancyButton>
    </p>
    <template v-else-if="note">
      <h1>{{ note.title }}</h1>
      <p v-if="note.access === ShareAccess.WRITE" class="join">
        You were invited to edit this note.
        <!-- Signing in, or creating an account, comes first -->
        <FancyButton :to="`/shared/${token}/join`">Sign in to edit</FancyButton>
      </p>
      <div class="content">{{ note.content }}</div>
      <footer>Last updated {{ updatedAt }} UTC</footer>
    </template>
  </main>
</template>

<style lang="css" scoped>
main {
  padding: 24px 0;
  font-size: 18px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

h1 {
  margin: 0 0 16px;
  font-size: 24px;
  line-height: 1.25;
}

.join {
  display: flex;
  gap: 16px;
  align-items: center;
  font-size: 16px;
}

.content {
  white-space: pre-wrap;
}

footer {
  margin-top: 32px;
  font-size: 14px;
  color: var(--color8);
}

.actions {
  display: flex;
  gap: 16px;
  align-items: center;
}
</style>
