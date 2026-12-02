<script setup lang="ts">
import { computed, useTemplateRef, watch } from 'vue'
import { answer, popups, type Popup } from '@/popup'
import FancyButton from './FancyButton.vue'

const popup = computed(() => popups[0] as Popup | undefined)
const dialog = useTemplateRef<HTMLDialogElement>('dialog')

// Reopened for each popup, so the first button of the next one gets focus
watch(
  popup,
  (shown) => {
    if (dialog.value!.open) dialog.value!.close()
    if (shown) dialog.value!.showModal()
  },
  { flush: 'post' },
)

// Escape and clicks on the backdrop close the dialog, that dismisses the
// popup. A close of our own comes when the dialog is reopened or empty.
function onClose() {
  if (popup.value && !dialog.value!.open) answer(popup.value, null)
}

// The content covers the whole dialog, so a click on the dialog itself is
// on the backdrop
function onClick(event: MouseEvent) {
  if (event.target === dialog.value) dialog.value!.close()
}
</script>

<template>
  <dialog ref="dialog" aria-labelledby="popup-message" @close="onClose" @click="onClick">
    <div v-if="popup" class="popup">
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
  </dialog>
</template>

<style lang="css" scoped>
dialog {
  max-width: min(400px, calc(100vw - 32px));
  padding: 0;
  color: var(--foreground);
  background-color: var(--background);
  border: 1px solid var(--color2);
  box-shadow: 5px 3px 0px var(--color3);
}

dialog::backdrop {
  background-color: rgb(0 0 0 / 60%);
}

.popup {
  padding: 16px;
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
