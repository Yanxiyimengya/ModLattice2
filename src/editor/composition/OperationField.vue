<script setup lang="ts">
import {computed} from 'vue';
import type {Catalog} from '../../../electron/platforms/bedrock/bedrock';
import {isValue,type Parameter,type Value} from '../../../electron/composition/tree';
import {operationField} from '../../../electron/platforms/bedrock/discovery/properties';
import {context} from '../../../electron/platforms/bedrock/compatibility/target';
import PropertyNode from '../entities/PropertyNode.vue';
import type {FieldHost} from '../entities/fieldHost';
const props=defineProps<{field:Parameter;catalog:Catalog;locked:boolean;value?:Value}>();
const emit=defineEmits<{change:[value?:Value]}>();
const spec=computed(()=>operationField(props.field.key));
const host:FieldHost={
  get ctx(){return context(props.catalog.target??'')},
  get locked(){return props.locked},get catalog(){return props.catalog},
  set(path,value){
    if(props.locked)return;
    if(value!==undefined && !isValue(value))return;
    const patch=(current:Value|undefined,i:number):Value|undefined=>{
      if(i===path.length)return value;
      const k=path[i];
      if(Array.isArray(current)){
        if(typeof k!=='number')return current;
        const out=current.slice(),next=patch(current[k],i+1);
        if(next===undefined)out.splice(k,1);else out[k]=next;
        return out;
      }
      const out=typeof current==='object' && current?{...current}:{};
      const next=patch(out[k],i+1);
      if(next===undefined)delete out[k];else out[k]=next;
      return out;
    };
    emit('change',patch(props.value,0));
  },
};
</script>
<template>
  <PropertyNode v-if="spec" :spec="spec" :host="host" :value="value" :name="field.key" :component="field.key" :required="!field.optional" :path="[]"/>
</template>
