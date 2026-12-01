<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { auth } from '@/auth'

const username = ref<string>()
const signOutFailed = ref(false)

onMounted(async () => {
  username.value = await auth.getUsername()
})

async function signOut() {
  signOutFailed.value = false
  try {
    await auth.signOut()
  } catch (e) {
    console.error('Sign out failed', e)
    signOutFailed.value = true
  }
}
</script>

<template>
  <main>
    <h1>Pebbenote</h1>
    <p v-if="username">Signed in as {{ username }}</p>
    <button type="button" @click="signOut">Sign out</button>
    <p v-if="signOutFailed" role="alert">
      Couldn't reach the login server. You may still be signed in there.
    </p>
  </main>
</template>
