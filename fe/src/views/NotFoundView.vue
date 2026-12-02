<script setup lang="ts">
const { message = "This page doesn't exist" } = defineProps<{ message?: string }>()
</script>

<template>
  <h2>{{ message }}</h2>
  <RouterLink to="/">Back to your notes</RouterLink>
</template>
