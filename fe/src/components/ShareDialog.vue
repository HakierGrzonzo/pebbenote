<script setup lang="ts">
import FancyButton from '@/components/FancyButton.vue'
import NoteSharing from '@/components/NoteSharing.vue'
import { onMounted, useTemplateRef } from 'vue'

// The sharing of the owner's note in a modal dialog, open while it is
// mounted. Give it a :key of the note.
const { noteId } = defineProps<{ noteId: string }>()
const emit = defineEmits<{ close: [] }>()

const dialog = useTemplateRef<HTMLDialogElement>('dialog')

onMounted(() => dialog.value!.showModal())

// The content covers the whole dialog, so a click on the dialog itself is
// on the backdrop
function onClick(event: MouseEvent) {
  if (event.target === dialog.value) dialog.value!.close()
}
</script>

<template>
  <!-- Escape, the backdrop and Close all close it -->
  <dialog ref="dialog" aria-labelledby="share-title" @close="emit('close')" @click="onClick">
    <div class="content">
      <div class="header">
        <h3 id="share-title">Share</h3>
        <FancyButton @click="dialog!.close()">Close</FancyButton>
      </div>
      <NoteSharing :note-id="noteId" />
    </div>
  </dialog>
</template>

<style lang="css" scoped>
dialog {
  width: min(480px, calc(100vw - 32px));
  max-width: none;
  padding: 0;
  color: var(--foreground);
  background-color: var(--background);
  border: 1px solid var(--color2);
}

dialog::backdrop {
  background-color: rgb(0 0 0 / 60%);
}

.content {
  padding: 16px;
}

.header {
  display: flex;
  gap: 16px;
  align-items: center;
  justify-content: space-between;
}

h3 {
  margin: 0;
}
</style>
