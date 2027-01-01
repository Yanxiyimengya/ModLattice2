import {reactive,ref,watch} from 'vue';

export const steps=[1,2,4,8,16,32,64];
const defaults={grid:true,snap:false,step:16,outlines:true,origin:true};
const key='modlattice.design2d.view.v1';
export const viewOptions=reactive({...defaults});
export const tool=ref<'select'|'move'|'pan'>('select');

function load(text:string|null){
  const next={...defaults};
  try{
    const input=JSON.parse(text??'{}');
    for(const flag of ['grid','snap','outlines','origin'] as const)
      if(typeof input?.[flag]==='boolean')next[flag]=input[flag];
    if(steps.includes(input?.step))next.step=input.step;
  }catch{/* Ignore corrupt preferences. */}
  Object.assign(viewOptions,next);
}
try{load(localStorage.getItem(key))}catch{/* Storage is optional. */}
window.addEventListener('storage',event=>{if(event.key===key)load(event.newValue)});
watch(viewOptions,value=>{
  try{localStorage.setItem(key,JSON.stringify(value))}catch{/* Keep the session settings. */}
});
export function changeView(id:string){
  if(id==='reset')Object.assign(viewOptions,defaults);
  else if(id==='grid'||id==='snap'||id==='outlines'||id==='origin')viewOptions[id]=!viewOptions[id];
  else if(id.startsWith('step:')&&steps.includes(Number(id.slice(5))))viewOptions.step=Number(id.slice(5));
}
