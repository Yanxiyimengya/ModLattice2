<script setup lang="ts">
import { computed } from 'vue';
import type { Board } from './board';
import type { Block, Parameter, Value } from '../../../electron/composition/tree';

const props = defineProps<{ board: Board }>();
defineSlots<{
  default(scope: { field: Parameter; block: Block; value: Value | undefined; update: (value: Value) => void }): unknown;
}>();
const selected = computed(() => {
  const { tree, model, selected } = props.board;
  return model.row(selected)?.block ?? tree;
});
const fields = computed(() => props.board.model.registry.get(selected.value.type).parameters ?? []);
function update(block: Block, field: Parameter, value: Value) {
  if (block === selected.value) props.board.model.update(block.id, { ...block.params, [field.key]:value });
}
</script>
<template>
  <template v-for="field in fields" :key="field.key">
    <slot :field="field" :block="selected" :value="selected.params[field.key]" :update="v => update(selected,field,v)"/>
  </template>
</template>
