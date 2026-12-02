<script setup lang="ts">
import { ref } from 'vue'
import { auth } from '@/auth'
import FancyButton from './FancyButton.vue'

const failed = ref(false)

async function signIn() {
  failed.value = false
  try {
    await auth.signIn('/')
  } catch (e) {
    console.error('Could not start the sign in', e)
    failed.value = true
  }
}
</script>

<template>
  <FancyButton @click="signIn"><slot /></FancyButton>
  <p v-if="failed" role="alert">Couldn't reach the login server. Try again later.</p>
</template>
