<script setup lang="ts">
import { RouterView } from 'vue-router'
import PopupHost from '@/components/PopupHost.vue'
</script>

<template>
  <RouterView />
  <PopupHost />
</template>

<style lang="css">
:root {
  /* Special */
  --background: #121216;
  --foreground: #cfdcde;
  --cursor: #cfdcde;

  /* Colors */
  --color0: #121216;
  --color1: #1a6d94;
  --color2: #1c78a2;
  --color3: #23cb9f;
  --color4: #1c62a2;
  --color5: #208bb9;
  --color6: #26b2d7;
  --color7: #cfdcde;
  --color8: #909a9b;
  --color9: #1a6d94;
  --color10: #1c78a2;
  --color11: #23cb9f;
  --color12: #1c62a2;
  --color13: #208bb9;
  --color14: #26b2d7;
  --color15: #cfdcde;
}

html {
  color: var(--foreground);
  background-color: var(--background);
  font-family: Karla, sans-serif;
}
body {
  margin: 0;
}

main {
  margin-left: auto;
  margin-right: auto;
  max-width: 800px;
}

@media (max-width: 816px) {
  main {
    margin-left: 8px;
    margin-right: 8px;
  }
}
</style>
