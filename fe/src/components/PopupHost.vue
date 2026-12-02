<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, useTemplateRef, watch } from 'vue'
import { answer, popups, type Popup } from '@/popup'
import FancyButton from './FancyButton.vue'

const popup = computed(() => popups[0] as Popup | undefined)
const box = useTemplateRef<HTMLElement>('box')

watch(popup, async (shown) => {
  if (!shown) return
  await nextTick()
  box.value?.querySelector('button')?.focus()
})

function dismiss() {
  if (popup.value) answer(popup.value, null)
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') dismiss()
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onUnmounted(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div v-if="popup" class="backdrop" @click.self="dismiss">
    <div ref="box" class="popup" role="dialog" aria-modal="true" aria-labelledby="popup-message">
      <p id="popup-message">{{ popup.message }}</p>
      <div class="buttons">
        <FancyButton
          v-for="button in popup.buttons"
          :key="button.label"
          @click="answer(popup, button.value)"
        >
          {{ button.label }}
        </FancyButton>
      </div>
    </div>
  </div>
</template>

<style lang="css" scoped>
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: center;
  background-color: rgb(0 0 0 / 60%);
}

.popup {
  max-width: min(400px, calc(100vw - 32px));
  padding: 16px;
  background-color: var(--background);
  border: 1px solid var(--color2);
  box-shadow: 5px 3px 0px var(--color3);
}

.popup p {
  margin-top: 0;
}

.buttons {
  display: flex;
  gap: 16px;
  justify-content: flex-end;
}
</style>
