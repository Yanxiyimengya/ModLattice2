<script setup lang="ts">
import { computed } from 'vue';
import { t } from '../../../electron/i18n';
import type { Block } from '../../../electron/composition/tree';
import ItemImage from '../loot/ItemImage.vue';
import { useLoot } from '../loot/editor';
import { interval, useTrade } from './editor';

const props = defineProps<{ trade:Block }>();
const { item, itemId } = useTrade();
const { resource } = useLoot();
function preview(c:Block) {
  const name = itemId(c);
  const enchanted = c.slots.functions?.some(f => f.type.includes('enchant'));
  const book = name === 'minecraft:book' && c.slots.functions?.some(f => f.type === 'enchant_book_for_trading');
  const icon = book && resource('minecraft:enchanted_book')?.image ? 'minecraft:enchanted_book' : name;
  return { id:c.id, name, icon, resource:item(c), count:interval(c.params.quantity), enchanted };
}
function describe(b: Block) {
  const list = b.slots.choice ?? [b];
  return { id:b.id, choices:list.length, items:list.slice(0,2).map(preview),
    title:list.map(c => String(c.params.item) + ' × ' + interval(c.params.quantity)).join(' / ') };
}
const sides = computed(() => [
  { label:t('trade.pay'), slots:props.trade.slots.wants?.map(describe) ?? [] },
  { label:t('trade.receive'), slots:props.trade.slots.gives?.map(describe) ?? [] },
]);
</script>
<template>
  <span class="exchange">
    <template v-for="(side,i) in sides" :key="i">
      <svg v-if="i" class="arrow" viewBox="0 0 24 20" fill="none" stroke="currentColor" stroke-width="2"
           stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
        <path d="M2 10H22M15 3L22 10 15 17"/>
      </svg>
      <span class="side" :aria-label="side.label">
        <em>{{ side.label }}</em>
        <span v-if="!side.slots.length" class="empty">…</span>
        <template v-for="(part,j) in side.slots" :key="part.id">
          <b v-if="j">+</b>
          <span class="stack" :title="part.title" :aria-label="part.title">
            <span v-for="(option,k) in part.items" :key="option.id" class="option" :data-item="option.name">
              <sup v-if="k">{{ t('trade.or') }}</sup>
              <ItemImage :id="option.icon" :class="{ enchanted:option.enchanted }"/>
              <small v-if="!option.resource?.image && !option.resource?.path">{{ option.name.split(':').at(-1) }}</small>
              <strong>{{ option.count }}</strong>
            </span>
            <sup v-if="part.choices>2">+{{ part.choices - 2 }}</sup>
            <sup v-if="part.choices>1" class="more">1/{{ part.choices }}</sup>
            <span v-if="!part.choices">…</span>
          </span>
        </template>
      </span>
    </template>
  </span>
</template>
<style scoped>
.more { display:none; }
.option { display:inline-flex; align-items:center; gap:3px; }
.exchange,.side,.stack { display:inline-flex; align-items:center; gap:5px; min-width:0; }
.exchange { gap:12px; font-variant-numeric:tabular-nums; }
em { font-style:normal; font-size:11px; color:var(--l-text-2); }
.stack,.empty {
  padding:2px 6px; gap:4px; height:30px; border-radius:var(--l-radius);
  background:color-mix(in srgb,var(--l-input) 70%,transparent);
  box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--l-line) 68%,transparent);
}
.stack :deep(:is(.loot-image,.thumbnail)) { width:23px; height:23px; flex:none; }
.enchanted { filter:drop-shadow(0 0 3px var(--l-accent-violet)); }
small { font-size:11px; max-width:68px; text-overflow:ellipsis; overflow:hidden; }
sup { font-size:10px; color:var(--l-accent); }
.arrow { width:23px; color:var(--l-accent-teal); flex:none; }
strong { font-size:13px; }
@container board (width < 510px) {
  em { display:none; }
  .exchange { gap:6px; }
  .stack { padding-inline:4px; }
}
@container board (width < 430px) {
  .option + .option,.option + sup:not(.more) { display:none; }
  .more { display:inline; }
}
@container board (width < 370px) {
  .side,.exchange,.stack { gap:3px; }
  .arrow { width:16px; }
  .stack :deep(:is(.loot-image,.thumbnail)) { width:18px; height:18px; }
  strong { font-size:11px; }
}
</style>
