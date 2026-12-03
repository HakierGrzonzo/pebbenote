<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router'

// With `to` it is a link that looks like the button, with `href` one that
// leaves the app
const { to, href } = defineProps<{ to?: RouteLocationRaw; href?: string }>()
</script>

<template>
  <RouterLink v-if="to !== undefined" class="fancyButton" :to="to"><slot /></RouterLink>
  <a v-else-if="href !== undefined" class="fancyButton" :href="href"><slot /></a>
  <button v-else type="button" class="fancyButton"><slot /></button>
</template>

<style lang="css" scoped>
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
  &:hover:not(:disabled) {
    background-color: var(--background);
    border-color: var(--color3);
    top: -3px;
    left: -5px;
    box-shadow: 5px 3px 0px var(--color3);
  }
  &:disabled {
    color: var(--color8);
    background-color: var(--background);
    border-color: var(--color8);
    cursor: not-allowed;
  }
}
</style>
