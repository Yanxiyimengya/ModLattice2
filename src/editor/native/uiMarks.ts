import {ref,watch,type Ref} from 'vue';

// Array offsets and the @base suffix change on reorder and rebase.
// Use escaped control names within each document for editor-only flags.
function address(id:string){
  return id.split('/').filter((_,i)=>i%3===1).map(s=>'/'+s.split('@')[0]).join('');
}
export function useUIMarks(project:string,path:Ref<string>){
  const flags=ref(new Map<string,number>());
  const key=()=>JSON.stringify(['modlattice.ui.marks',project,path.value]);
  watch(path,()=>{
    flags.value=new Map();
    if(!path.value)return;
    try{
      const data=JSON.parse(localStorage.getItem(key())??'{}');
      for(const [id,value] of Object.entries(data))
        if(id.startsWith('/')&&typeof value==='number'&&[1,2,3].includes(value))flags.value.set(id,value);
    }catch{/* A corrupt item does not prevent editing. */}
  },{immediate:true,flush:'sync'});
  function save(){
    try{
      if(flags.value.size)localStorage.setItem(key(),JSON.stringify(Object.fromEntries(flags.value)));
      else localStorage.removeItem(key());
    }catch{/* Keep marks in memory if storage is full. */}
  }
  function toggle(id:string,flag:'lock'|'group'){
    const k=address(id);
    const value=(flags.value.get(k)??0)^(flag==='lock'?1:2);
    if(value)flags.value.set(k,value);
    else flags.value.delete(k);
    save();
  }
  // Transfer descendants too. On deletion retain flags with the undo record.
  function transition(id:string,next?:string){
    const from=address(id),to=next?address(next):'';
    if(!from||from===to)return;
    let removed:[string,number][]=[];
    function transfer(undo:boolean){
      const a=undo?to:from,b=undo?from:to;
      const entries=a?[...flags.value].filter(([k])=>k===a||k.startsWith(a+'/')):removed;
      if(!entries.length)return;
      for(const [k] of entries)flags.value.delete(k);
      if(b)for(const [k,value] of entries)flags.value.set(b+(a?k.slice(a.length):k.slice(from.length)),value);
      else removed=entries;
      save();
    }
    transfer(false);
    return transfer;
  }
  return {toggle,transition,locked:(id:string)=>!!((flags.value.get(address(id))??0)&1),
    grouped:(id:string)=>!!((flags.value.get(address(id))??0)&2)};
}
