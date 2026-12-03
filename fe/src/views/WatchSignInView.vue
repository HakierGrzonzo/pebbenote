<script setup lang="ts">
import FancyButton from '@/components/FancyButton.vue'
import { computed } from 'vue'
import { useRoute } from 'vue-router'

// The watch settings open this page with the user code of the device sign in
// the watch started. Approving it happens on Keycloak, the watch notices by
// itself. Only the code comes from the link, so it can't send anyone elsewhere.
const route = useRoute()

type Watch = { state: 'none' } | { state: 'invalid' } | { state: 'code'; code: string; url: string }

const watch = computed<Watch>(() => {
  const code = route.query.user_code
  if (code === undefined) return { state: 'none' }
  if (typeof code !== 'string' || !/^[A-Z0-9-]{1,32}$/.test(code)) return { state: 'invalid' }
  const url = `${import.meta.env.VITE_OIDC_ISSUER}/device?user_code=${encodeURIComponent(code)}`
  return { state: 'code', code, url }
})
</script>

<template>
  <h2>Connect your watch</h2>
  <template v-if="watch.state === 'code'">
    <p>
      Check that your watch's settings show the code <strong>{{ watch.code }}</strong
      >, then approve it. The watch signs in by itself.
    </p>
    <p class="actions">
      <FancyButton :href="watch.url">Approve the watch</FancyButton>
      <FancyButton to="/">Your notes</FancyButton>
    </p>
  </template>
  <template v-else>
    <p v-if="watch.state === 'invalid'" role="alert">This link doesn't have a valid code.</p>
    <p>Open pebbenote's settings in the Pebble app on your phone and follow its link.</p>
    <FancyButton to="/">Your notes</FancyButton>
  </template>
</template>

<style lang="css" scoped>
.actions {
  display: flex;
  gap: 16px;
  align-items: center;
}
</style>
