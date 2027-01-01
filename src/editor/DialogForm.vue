<script setup lang="ts">
import { ref } from 'vue';

const element = ref<HTMLFormElement>();
defineExpose({ element });
</script>

<template>
  <form ref="element" class="dialog-form">
    <div class="dialog-fields"><slot/></div>
    <footer class="l-dialog-actions"><slot name="actions"/></footer>
  </form>
</template>

<style>
/* Only the fields scroll. Keep nested pickers and their own dialogs independent. */
.l-dialog[open]:has(> .l-dialog-body > .dialog-form) {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  overflow: hidden;
}
.l-dialog-body:has(> .dialog-form), .dialog-form {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  min-height: 0;
  padding: 0;
}
.dialog-form { grid-template-rows: minmax(0, 1fr) auto; }
.dialog-form > .dialog-fields {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  padding: 10px 18px 18px;
  scroll-padding-block: 10px;
  overflow: auto;
  overscroll-behavior: contain;
  overflow-wrap: anywhere;
}
.dialog-fields > :is(.l-switch, .l-check) { justify-self: start; }
.dialog-form > .l-dialog-actions {
  align-items: center;
  gap: 9px;
  margin-top: 0;
  padding: 14px 18px;
  border-top: 1px solid var(--l-line);
}
@media (max-height: 460px) {
  .dialog-form > .dialog-fields { gap: 8px; padding-block: 5px 10px; }
  .dialog-form > .l-dialog-actions { padding-block: 9px; }
}
</style>
