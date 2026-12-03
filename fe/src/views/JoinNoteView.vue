<script setup lang="ts">
import { apiClient } from '@/apiClient'
import { isApiError } from '@/apiErrors'
import FancyButton from '@/components/FancyButton.vue'
import { ref, watch } from 'vue'
import { useRouter } from 'vue-router'

// Opened from an edit link once signed in: adds the note to the user's notes
// and opens it
const { token } = defineProps<{ token: string }>()
const joinState = ref<'joining' | 'unavailable' | 'error'>('joining')

const router = useRouter()

async function join() {
  joinState.value = 'joining'
  try {
    const note = await apiClient.sharing.joinSharedNote(token)
    // This page in the history would only join again
    await router.replace(`/notes/${note.note_id}`)
  } catch (e) {
    // The same whatever is wrong with the link, also for a view-only one
    joinState.value = isApiError(e, 404, 422) ? 'unavailable' : 'error'
  }
}

watch(() => token, join, { immediate: true })
</script>

<template>
  <p v-if="joinState === 'joining'">Opening the note...</p>
  <template v-else-if="joinState === 'unavailable'">
    <h2>Note unavailable</h2>
    <p>This link was turned off, can't be used to edit, or the note is no longer available.</p>
    <FancyButton to="/">Your notes</FancyButton>
  </template>
  <p v-else class="actions" role="alert">
    Couldn't open the note
    <FancyButton @click="join">Retry</FancyButton>
  </p>
</template>

<style lang="css" scoped>
.actions {
  display: flex;
  gap: 16px;
  align-items: center;
}
</style>
