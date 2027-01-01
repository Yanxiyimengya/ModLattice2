<script setup lang="ts">
import { computed } from 'vue';
import { reference, type Slot } from '../../../electron/platforms/bedrock/recipes/model';
import { stations } from '../../../electron/platforms/bedrock/recipes/presets';
import RecipeArrow from './RecipeArrow.vue';
import RecipeCell from './RecipeCell.vue';
import { stationTitle, useRecipe } from './editor';
import { potionLabel } from './brewing';

defineEmits<{ popup:[event:MouseEvent,slot:Slot] }>();
const { board,inputs } = useRecipe();
const r = computed(() => board.value!);
const heat = computed(() => r.value.type === 'furnace');
const sources = computed(() => heat.value
  ? stations.furnace.filter(id => Array.isArray(r.value.data.tags) && r.value.data.tags.includes(id))
  : ['brewing_stand']);
const stationNames = computed(() => sources.value.map(stationTitle).join(', '));
</script>

<template>
  <section class="process" :class="{heat,brew:!heat,soul:sources.length===1 && sources[0]==='soul_campfire'}"
           :data-process="r.mode" :aria-label="stationNames">
    <div v-for="slot in [...inputs,...r.outputs]" :key="slot.id" class="port" :class="slot.id">
      <RecipeCell :slot="slot" @popup="(e,s)=>$emit('popup',e,s)"/>
      <span v-if="!heat && slot.role!=='reagent' && slot.value" :title="reference(slot.value)">
        {{ potionLabel(reference(slot.value)) }}
      </span>
    </div>
    <svg v-if="heat" class="flame" viewBox="0 0 20 20" aria-hidden="true">
      <path fill="currentColor" d="M2 9h2V5h2v5h2V6h2V1h2v3h2v4h2v2h2v6h-2v2H4v-2H2z"/>
      <path fill="var(--core)" d="M6 13h2v-2h2V8h2v4h2v4h-2v2H8v-2H6z"/>
    </svg>
    <svg v-else class="bubbles" viewBox="0 0 12 12" aria-hidden="true">
      <path fill="currentColor" d="M3 0h3v3H3zm4 4h2v2H7zM2 7h4v4H2z"/>
    </svg>
    <RecipeArrow/>
  </section>
</template>

<style scoped>
.process {
  --unit:clamp(1.4px,min((100cqw - 16px)/96,(100cqh - var(--reserve,16px))/58),5px);
  --cell:calc(18 * var(--unit));
  display:grid; flex:none; margin:auto; align-items:center; justify-items:center;
  padding:calc(7 * var(--unit)); grid-template-columns:var(--cell) calc(38 * var(--unit)) calc(26 * var(--unit));
  grid-template-rows:var(--cell) calc(16 * var(--unit)) calc(10 * var(--unit));
}
.in0 { grid-area:1/1; }
.out0 { grid-area:1/3/4; --slot-size:calc(26 * var(--unit)); }
.arrow { grid-area:1/2/4; }
.flame { grid-area:2/1; width:calc(14 * var(--unit)); color:#e36818; --core:#ffe45c; }
.soul .flame { color:#14a5b1; --core:#cdffff; }
.brew {
  --unit:clamp(1.4px,min((100cqw - 16px)/96,(100cqh - var(--reserve,16px) - 21px)/56),5px);
  grid-template-columns:calc(25 * var(--unit)) calc(32 * var(--unit)) calc(25 * var(--unit));
  grid-template-rows:var(--cell) calc(6 * var(--unit)) var(--cell);
  padding-bottom:calc(7 * var(--unit) + 21px);
}
.brew .in0 { grid-area:3/1; }
.brew .in1 { grid-area:1/2; }
.brew .out0 { grid-area:3/3; --slot-size:var(--cell); }
.brew .arrow { grid-area:3/2; }
.bubbles { grid-area:2/2; width:calc(6 * var(--unit)); color:white; }
.port { position:relative; display:grid; justify-items:center; }
.port span { position:absolute; top:calc(100% + 4px); max-width:calc(44 * var(--unit)); text-overflow:ellipsis;
  overflow:hidden; font-size:12px; white-space:nowrap; color:#303030; }
@container stage (height < 150px) {
  .brew { padding-bottom:calc(7 * var(--unit)); }
  .port span { display:none; }
}
</style>
