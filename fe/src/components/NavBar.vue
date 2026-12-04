<script setup lang="ts">
import { RouterLink } from 'vue-router'
import { auth } from '@/auth'

// Keycloak's account console, its referrer params show a link back to the app
const accountUrl = `${import.meta.env.VITE_OIDC_ISSUER}/account?${new URLSearchParams({
  referrer: 'pebbenote-web',
  referrer_uri: `${window.location.origin}/`,
})}`
</script>

<template>
  <nav>
    <RouterLink to="/">
      <h1>PebbeNote</h1>
    </RouterLink>
    <div class="right-content">
      <a :href="accountUrl">Account</a>
      <button type="button" @click="auth.signOut()">Log Out</button>
    </div>
  </nav>
</template>

<style lang="css" scoped>
nav {
  display: flex;
  justify-content: space-between;
  align-items: center;
  position: sticky;
  top: 0;
  left: 0;
  background-color: var(--color13);
  margin: 0;
  padding: 8px;
  font-size: 16px;
  h1 {
    margin: 0;
    padding: 0;
    font-size: 24px;
  }
  a,
  button {
    text-decoration: none;
    color: var(--foreground);
    transition: all ease-in-out 200ms;
    &:hover {
      color: var(--color3);
    }
  }
  button {
    background: none;
    border: none;
    padding: 0;
    font: inherit;
    cursor: pointer;
  }
}
.right-content {
  display: flex;
  align-items: center;
  gap: 16px;
}
</style>
