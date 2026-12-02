<script setup lang="ts">
import SignInButton from '../components/SignInButton.vue'
</script>

<template>
  <main>
    <h1>Couldn't sign you in</h1>
    <p>The sign in didn't finish, or the login server can't be reached.</p>
    <SignInButton>Try again</SignInButton>
  </main>
</template>
