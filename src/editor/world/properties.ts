import {computed,h,provide,reactive,shallowReactive,type InjectionKey,inject} from 'vue';
import {createPropertyEditorRegistry,LSlider,propertyEditorsKey,type PropertyField,type PropertyGroup} from 'lattice-ui';

declare module 'lattice-ui' {
  interface PropertyExtensions {
    'world.time':{value:number};
  }
}
export type Pane='scene'|'lighting';
export interface Section {
  pane:Pane;
  group:()=>PropertyGroup|undefined;
  change:(field:PropertyField)=>void;
}
const key:InjectionKey<ReturnType<typeof provideWorldProperties>>=Symbol('world.properties');
export const useWorldProperties=()=>inject(key)!;

// Each open scene owns its editor registry, collapse state and extension lifetime.
// Fields are projections of the active tool. Scene state never lives in the inspector.
export function provideWorldProperties(){
  const registry=createPropertyEditorRegistry();
  provide(propertyEditorsKey,registry);
  registry.register('world.time',{
    render:({control,field,update})=>h('div',{class:'world-clock'},[
      h(LSlider,{...control,modelValue:field.value,min:0,max:23.75,step:.25,showValue:false,'onUpdate:modelValue':update}),
      h('code',String(Math.floor(field.value)).padStart(2,'0')+':'+String(Math.round(field.value%1*60)).padStart(2,'0')),
    ]),
  });
  const sections=shallowReactive(new Map<string,Section>()),collapsed=reactive(new Map<string,boolean>());
  function register(id:string,extension:Section){
    if(sections.has(id))throw Error('Duplicate world property group '+id);
    sections.set(id,extension);
    return ()=>{if(sections.get(id)===extension)sections.delete(id);};
  }
  const groups=computed(()=>{
    const panes:Record<Pane,PropertyGroup[]>={scene:[],lighting:[]};
    for(const [id,section] of sections){
      const g=section.group();
      if(g)panes[section.pane].push({...g,id,collapsed:collapsed.get(id)??g.collapsed});
    }
    return panes;
  });
  function layout(next:PropertyGroup[]){
    for(const g of next)collapsed.set(g.id,!!g.collapsed);
  }
  function change(id:string,field:PropertyField){
    const section=sections.get(id);
    const group=section?.group();
    if(!section||!group||group.disabled)return;
    if(group.fields.some(f=>!f.disabled&&f.id===field.id&&f.kind===field.kind))section.change(field);
  }
  const api={registry,register,groups,layout,change};
  provide(key,api);
  return api;
}
