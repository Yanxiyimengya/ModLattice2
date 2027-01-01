<script setup lang="ts">
import { ref, useId } from 'vue';
import { LInput } from 'lattice-ui';
import { useFieldFeedback, type FieldFeedback } from './formFeedback';

const props = defineProps<FieldFeedback>();
const value = defineModel<string>({ required: true });
const input = ref<InstanceType<typeof LInput>>();
const description = ref<HTMLElement>();
const id = 'form-field-' + useId();

useFieldFeedback(id, props, () => {
  const owner = description.value?.closest('dialog[open]');
  if (owner?.contains(document.activeElement)) input.value?.focusAndSelect();
});
</script>

<template>
  <LInput ref="input" v-model="value" :label="label" :invalid="!!reason" :title="reason || undefined"
          :described-by="reason ? id : undefined">
    <template #suffix>
      <span v-if="reason" :id="id" ref="description" class="field-reason" role="alert">{{ reason }}</span>
    </template>
  </LInput>
</template>

<style scoped>
.field-reason { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
</style>
