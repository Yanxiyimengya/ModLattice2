<script setup lang="ts">
import {onMounted,shallowRef} from 'vue';
import {LButton,LGridContainer} from 'lattice-ui';
import type {HotbarSprites} from '../../../electron/platforms/bedrock/world/types';
import type {Tiles} from './tiles';
import BlockIcon from './BlockIcon.vue';

const props=defineProps<{session:string;cells:{name:string}[];active:number;tiles?:Tiles;label:string}>();
const emit=defineEmits<{choose:[index:number];pick:[index:number]}>();
const sprites=shallowRef<HotbarSprites>();
onMounted(async()=>{
  try{sprites.value=(await window.desktop.worldScene(props.session,{type:'hotbar'})).hotbar;}
  catch{/* A missing sprite pair leaves the normal theme controls in place. */}
});
</script>

<template>
  <div class="world-hotbar" :class="{vanilla:sprites}" role="toolbar" :aria-label="label">
    <template v-if="sprites">
      <img class="bar-sprite" :src="sprites.bar" alt="" draggable="false"/>
      <img class="slot-sprite" :src="sprites.selection" :style="{'--slot':active}" alt="" draggable="false"/>
    </template>
    <LGridContainer :columns="9" :gap="sprites?0:3" :animated="false">
      <LButton v-for="n in 9" :key="n" :variant="sprites?'subtle':'secondary'" :data-world-slot="n"
        :title="cells[n-1]?.name" :label="cells[n-1]?.name??String(n)" :aria-keyshortcuts="String(n)"
        :aria-current="active===n-1" :aria-pressed="sprites?undefined:active===n-1"
        @click="emit('choose',n-1)" @dblclick="emit('pick',n-1)">
        <BlockIcon v-if="cells[n-1]" :name="cells[n-1].name" :tiles="tiles"/>
      </LButton>
    </LGridContainer>
  </div>
</template>

<style scoped>
/* Java Hud.extractItemHotbar: 182x22, nine 20px slots around 16px icons.
   Select an integer scale in device pixels whenever the viewport permits. */
.world-hotbar{
  --pixel:min(.5cqw,2.7px);
  position:absolute;bottom:14px;left:50%;translate:-50% 0;
  width:calc(182 * var(--pixel));padding:var(--pixel);isolation:isolate;
}
@supports (width:round(down, 1px, 1px)){
  .world-hotbar{--pixel:max(1px,round(down,min(.5cqw,2.7px),calc(1px / var(--density,1))))}
}
.world-hotbar>img{position:absolute;image-rendering:pixelated;pointer-events:none}
.bar-sprite{inset:0;width:100%;height:100%;z-index:-1}
.slot-sprite{top:calc(-1 * var(--pixel));left:calc((var(--slot) * 20 - 1) * var(--pixel));
  width:calc(24 * var(--pixel));height:calc(23 * var(--pixel));z-index:1}
.world-hotbar .l-button{padding:0;min-width:0;min-height:0;height:calc(20 * var(--pixel))}
.world-hotbar .l-button :deep(> :is(img,.thumbnail)){width:80%;height:80%;object-fit:contain}
.vanilla .l-button{--l-control-radius:0px}
</style>
