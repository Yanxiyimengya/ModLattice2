import { computed, nextTick, reactive, ref, shallowRef, toRef, watch, type Ref } from 'vue';
import { msg, type Text } from '../../../electron/i18n';
import { resourceJson, type Catalog, type Entry } from '../../../electron/platforms/bedrock/bedrock';
import { geometryRecords } from '../../../electron/platforms/bedrock/native/geometry';
import { context } from '../../../electron/platforms/bedrock/compatibility/target';
import { capability } from '../../../electron/platforms/bedrock/compatibility/bedrock';
import { suggestTexture } from '../../../electron/platforms/bedrock/animation/associations';
import type { AnimationEditor } from '../animation/editor';
import type { useDocuments } from '../documents';
import type { ModelPreviews } from '../modelPreviews';
import { bonePath, center, changes, cubeAt, emptyDraft, indexModel, keyOf, mirrored, nextName,
  packBoxes, partPath, slot, sum, translateBone, translateCube, zero,
  type Bone, type Cube, type Change, type Draft, type Face, type Geometry, type Part, type Point, type Tool } from './model';

export function useModelEditor(docs:ReturnType<typeof useDocuments>, catalog:Ref<Catalog>, entry:Ref<Entry|undefined>,
    models:ModelPreviews, animation:AnimationEditor, notify:(text:Text)=>void, reveal:()=>void) {
  const active=computed(()=>!!docs.current.value?.model && !docs.current.value.sourceMode && entry.value?.kind==='model');
  const path=computed(()=>active.value?docs.selected.value:'');
  const documentBody=computed(()=>{
    const doc=docs.current.value;
    if(!path.value || !doc?.revision || !doc.model) return;
    try {return resourceJson(doc.model.getValue());} catch {return;}
  });
  const source=computed(()=>{
    if(!documentBody.value)return;
    try {return geometryRecords(documentBody.value);} catch{return;}
  });
  const canRotateUV=computed(()=>!!catalog.value.target&&typeof documentBody.value?.format_version==='string'&&
    capability(context(catalog.value.target,documentBody.value.format_version),'geometry.uv_rotation').allowed);
  const choice=ref('');
  const record=computed(()=>source.value?.find(r=>r.id===choice.value)??source.value?.[0]);
  const id=computed(()=>record.value?.id??'');
  const model=computed(()=>record.value&&!record.value.key ? indexModel(record.value.body as unknown as Geometry):undefined);
  const locked=computed(()=>!model.value || !!(docs.current.value?.external || docs.current.value?.readOnly || docs.current.value?.saving));
  const tool=toRef(animation,'tool'), local=ref(false), snap=ref(true), wire=ref(false), skeleton=ref(false);
  const hidden=shallowRef(new Set<string>()), frozen=shallowRef(new Set<string>());
  const selection=shallowRef<Part[]>([]), face=ref<Face>('north');
  const draft=shallowRef<Draft>();
  const selected=computed(()=>selection.value.at(-1));
  const bone=computed(()=>selected.value&&model.value?.bones[selected.value.bone]);
  const cube=computed(()=>selected.value&&model.value?cubeAt(model.value,selected.value):undefined);
  const folder=computed(()=>selected.value?.bone??model.value?.roots[0]??0);
  const geometryKey=computed(()=>JSON.stringify([path.value,id.value]));
  const visible=computed(()=>{
    const m=model.value, masked=new Set<string>();
    if(m) for(const i of m.order) {
      const k=keyOf({bone:i});
      if(hidden.value.has(k)||masked.has(keyOf({bone:m.parents[i]}))) masked.add(k);
    }
    return masked;
  });
  function isHidden(p:Part) {return visible.value.has(keyOf({bone:p.bone}))||hidden.value.has(keyOf(p));}
  function isFrozen(p:Part) {
    if (frozen.value.has(keyOf(p))) return true;
    for(let i=p.bone;i>=0;i=model.value?.parents[i]??-1) if(frozen.value.has(keyOf({bone:i})))return true;
    return false;
  }
  function affectsFrozen(p:Part) {
    if(!frozen.value.size)return false;
    if(isFrozen(p))return true;
    if(p.cube!==undefined||!model.value)return false;
    const branch=new Set(model.value.branch(p.bone));
    for(const key of frozen.value)if(branch.has(Number(key.split('/')[0])))return true;
    return false;
  }
  const blocked=computed(()=>locked.value||!selected.value||selection.value.some(affectsFrozen));
  function toggle(p:Part,lock=false) {
    const store=lock?frozen:hidden, set=new Set(store.value), key=keyOf(p);
    if (set.has(key)) set.delete(key); else set.add(key);
    store.value=set;
    if(!lock) selection.value=selection.value.filter(s=>!isHidden(s));
  }
  function pick(p?:Part,extend=false,side?:Face) {
    const m=model.value;
    if(!m||!p||!m.bones[p.bone]) {selection.value=[];return;}
    const prior=selection.value;
    selection.value=extend && p.cube!==undefined && prior.every(s=>s.cube!==undefined)
      ? prior.some(s=>keyOf(p)===keyOf(s))?prior.filter(s=>keyOf(s)!==keyOf(p)):[...prior,p] : [p];
    if(side) face.value=side;
    if(p.cube===undefined && tool.value==='scale') tool.value='position';
    reveal();
  }
  // Switching to a clip or painting the texture must not lose the active part.
  // The weak key releases selections when a Monaco document closes.
  const views=new WeakMap<object,{id:string;revision:number;selection:Part[];hidden:Set<string>;frozen:Set<string>;face:Face}>();
  watch(path,v=>{
    const owner=docs.current.value?.model;
    choice.value=(owner&&views.get(owner)?.id)??catalog.value.imports[v]?.preview??'';
  },{immediate:true,flush:'sync'});
  watch(geometryKey,(_,__,onLeave)=>{
    const doc=active.value?docs.current.value:undefined,owner=doc?.model,name=id.value;
    const saved=owner&&views.get(owner);
    const prior=saved&&saved.id===name&&saved.revision===doc?.revision?saved:undefined;
    hidden.value=prior?.hidden??new Set();
    frozen.value=prior?.frozen??new Set();
    draft.value=undefined;
    face.value=prior?.face??'north';
    const m=model.value;
    selection.value=prior?.selection??(m?.cubes[0]?[m.cubes[0]]:m?.roots.length?[{bone:m.roots[0]}]:[]);
    if(doc&&owner)onLeave(()=>views.set(owner,{id:name,revision:doc.revision,selection:selection.value,
      hidden:hidden.value,frozen:frozen.value,face:face.value}));
  },{immediate:true});
  watch(model,(next,old)=>{
    draft.value=undefined;
    if(!next) return;
    if(old&&old.geometry.description.identifier===next.geometry.description.identifier &&
      (next.bones.length!==old.bones.length || next.bones.some((b,i)=>b.cubes?.length!==old.bones[i].cubes?.length))) {
      for(const store of [hidden,frozen]) {
        if(!store.value.size)continue;
        const keep=new Set<string>();
        for(const key of store.value) {
          const [i,j]=key.split('/'), b=old.bones[Number(i)], owner=b&&next.names.get(b.name);
          if(owner===undefined)continue;
          if(!j){keep.add(keyOf({bone:owner}));continue;}
          const before=b.cubes?.[Number(j)],after=next.bones[owner].cubes;
          if(!before||!after)continue;
          const signature=JSON.stringify(before);
          const cube=JSON.stringify(after[Number(j)])===signature?Number(j):after.findIndex(c=>JSON.stringify(c)===signature);
          if(cube>=0)keep.add(keyOf({bone:owner,cube}));
        }
        store.value=keep;
      }
    }
    selection.value=selection.value.filter(p=>next.bones[p.bone] && (p.cube===undefined||cubeAt(next,p)));
  });
  const appearance=computed(()=>models.index.value(path.value,id.value));
  const texture=computed(()=>{
    const look=appearance.value;
    if(look) return look.missing?undefined:look.file;
    if(path.value&&id.value&&look===undefined)return suggestTexture(catalog.value,path.value,id.value);
  });
  function bindTexture(file:string|null){models.set(path.value,id.value,file);}
  // Only composite a pending PNG when a 3D document actually consumes it.
  // The pixel editor keeps ownership of its layers and stroke history.
  const pixelImage=computed(()=>{
    const file=active.value?texture.value:animation.active?animation.target.texture:undefined;
    const doc=file&&docs.files.find(f=>f.path===file);
    if(!doc||!doc.pixels?.dirty)return;
    const px=doc.pixels,canvas=document.createElement('canvas');
    canvas.width=px.width;canvas.height=px.height;
    const ctx=canvas.getContext('2d')!;
    const image=ctx.createImageData(px.width,px.height);
    new Uint32Array(image.data.buffer).set(px.composite());
    ctx.putImageData(image,0,0);
    return {hash:doc.disk.hash+'-'+px.version,content:canvas.toDataURL()};
  });
  const clips=computed(()=>catalog.value.objects.filter(o=>o.kind==='animation'&&!o.issue).flatMap(o=>
    (o.animations??[]).map(name=>({name,path:o.path,match:o.animationBones?.[name]?.some(b=>model.value?.names.has(b))})))
    .sort((a,b)=>Number(!!b.match)-Number(!!a.match)));
  const swatches=computed(()=>animation.swatches);
  function edit(edits:Change[]) {
    const doc=docs.current.value;
    if (!edits.length || locked.value || !record.value || !doc || doc.path!==path.value) return false;
    const before=doc.revision, root=['minecraft:geometry',record.value.index];
    docs.editMany(edits.map(e=>({...e,keys:[...root,...e.keys]})));
    return before!==doc.revision;
  }
  function update(field:string,value:unknown) {
    if(blocked.value || !selected.value) return;
    edit([{keys:[...partPath(selected.value),field],value}]);
  }
  function commit(index:NonNullable<typeof model.value>,value:Draft) {
    draft.value=undefined;
    if(model.value===index&&!blocked.value)edit(changes(index,value));
  }
  function setVector(field:'origin'|'pivot'|'rotation'|'size',v:Point) {
    if (!v.every(Number.isFinite) || field==='size'&&v.some(n=>n<0)) return;
    if(field==='pivot')return setPivot(v);
    update(field,v);
  }
  async function setPivot(next?:Point) {
    const m=model.value,p=selected.value,c=cube.value;
    if(!m||!p||blocked.value||(!next&&!c))return;
    const {movePivot,centerPivot}=await import('./transform');
    if(model.value===m&&p===selected.value)commit(m,movePivot(m,p,next??centerPivot(c!)));
  }
  function addBone() {
    const m=model.value;
    if (!m||locked.value||m.bones.length>=512 || (selected.value&&isFrozen(selected.value))) return;
    const pivot=cube.value?center(cube.value):bone.value?.pivot??zero;
    const b:Bone={name:nextName(m.names.keys(),m.bones.length?'bone':'root'),pivot};
    if(bone.value)b.parent=bone.value.name;
    if(edit([{keys:bonePath(m.bones.length),value:b}]))pick({bone:m.bones.length});
  }
  function addCube() {
    const m=model.value;
    if(!m||locked.value || m.cubes.length>=2048 || isFrozen({bone:folder.value}))return;
    const b=m.bones[folder.value],origin=sum(b?.pivot??zero,[-2,0,-2]);
    const c:Cube={origin,size:[4,4,4],uv:[0,0]};
    const p={bone:folder.value,cube:b?.cubes?.length??0};
    const change=b?{keys:[...bonePath(p.bone),'cubes'],value:[...b.cubes??[],c]}:
      {keys:bonePath(0),value:{name:'root',pivot:zero,cubes:[c]}};
    if(edit([change]))pick(p);
  }
  function linkedBone(name:string) {
    const users=new Set(catalog.value.objects.filter(o=>(o.clientModel??o.attachment)?.geometry===id.value)
      .flatMap(o=>Object.values(o.animationRefs??{})));
    const uses=(file:string,clip:string)=>users.has(clip)||animation.previewFor(file,clip)===path.value+'#'+id.value;
    if(catalog.value.objects.some(o=>o.kind==='animation' && o.animations?.some(clip=>
        o.animationBones?.[clip]?.includes(name)&&uses(o.path,clip))))return true;
    return docs.files.some(doc=>{
      if(!doc.dirty||!doc.revision||!doc.model||!catalog.value.objects.some(o=>o.path===doc.path&&o.kind==='animation'))return false;
      try {return Object.entries(resourceJson(doc.model.getValue()).animations??{}).some(([clip,v])=>
        !!v&&typeof v==='object' && 'bones' in v && !!v.bones && Object.hasOwn(v.bones,name)&&uses(doc.path,clip));} catch{return false;}
    });
  }
  function rename(name:string) {
    const m=model.value,s=selected.value;
    if(!s||!m||blocked.value||s.cube!==undefined||name===bone.value?.name)return;
    if(!/^[\w.-]+$/.test(name)||m.names.has(name)) return notify(msg('voxel.invalidName'));
    if(linkedBone(m.bones[s.bone].name)) return notify(msg('voxel.linked'));
    edit([{keys:[...bonePath(s.bone),'name'],value:name},...m.children[s.bone].map(i=>({keys:[...bonePath(i),'parent'],value:name}))]);
  }
  async function move(p:Part,target:number) {
    const m=model.value;
    if(!m)return;
    const {reparent}=await import('./transform');
    if(m!==model.value||affectsFrozen(p)||target>=0&&isFrozen({bone:target}))return;
    const next=p.cube===undefined?p:{bone:target,cube:m.bones[target]?.cubes?.length??0};
    if(edit(reparent(m,p,target))) pick(next);
  }
  async function remove() {
    const m=model.value,p=selected.value;
    if(!m||!p||blocked.value)return;
    if(p.cube===undefined) {
      if(linkedBone(m.bones[p.bone].name)) return notify(msg('voxel.linked'));
      // Ungroup without discarding descendants or their geometry.
      if(m.parents[p.bone]<0 && m.bones[p.bone].cubes?.length)return notify(msg('voxel.rootCubes'));
      const {ungroup}=await import('./transform');
      if(m===model.value&&p===selected.value&&!blocked.value&&edit(ungroup(m,p.bone)))pick();
    } else {
      const ids=new Set(selection.value.map(keyOf));
      const changes=[...new Set(selection.value.map(p=>p.bone))].map(i=>({keys:[...bonePath(i),'cubes'],
        value:m.bones[i].cubes!.filter((_,j)=>!ids.has(keyOf({bone:i,cube:j})))}));
      if(edit(changes))pick({bone:p.bone});
    }
  }
  type Clipboard={cubes:Cube[];bones?:Bone[]};
  let clipboard:Clipboard|undefined;
  function copy():Clipboard|undefined {
    const m=model.value,p=selected.value;
    if(m&&p)return p.cube===undefined?{cubes:[],bones:m.branch(p.bone).map(i=>m.bones[i])}:
      {cubes:selection.value.map(s=>cubeAt(m,s)!)};
  }
  function paste(data:Clipboard|undefined,duplicate=false) {
    const m=model.value;
    if(!m||!data||locked.value||isFrozen({bone:folder.value}))return;
    const delta:Point=duplicate?[1,0,0]:[0,0,0];
    if(data.bones) {
      if (m.bones.length+data.bones.length>512 || m.cubes.length+data.bones.reduce((n,b)=>n+(b.cubes?.length??0),0)>2048) return;
      const names=new Map<string,string>();
      const bones=data.bones.map((b,i)=>{
        const name=nextName([...m.names.keys(),...names.values()],b.name);
        names.set(b.name,name);
        const parent=i?names.get(b.parent!):duplicate?b.parent:bone.value?.name;
        return {...translateBone(b,delta),name,parent};
      });
      if(edit([{keys:['bones'],value:[...m.bones,...bones]}]))pick({bone:m.bones.length});
      return;
    }
    const owner=m.bones[folder.value];
    if(!owner||m.cubes.length+data.cubes.length>2048)return;
    const groups=new Map<number,Cube[]>();
    const added=data.cubes.map((cube,i)=>{
      const bone=duplicate?selection.value[i].bone:folder.value;
      const cubes=groups.get(bone)??m.bones[bone].cubes?.slice()??[];
      groups.set(bone,cubes);
      return {bone,cube:cubes.push(translateCube(cube,delta))-1};
    });
    if(edit([...groups].map(([i,value])=>({keys:[...bonePath(i),'cubes'],value}))))selection.value=added;
  }
  function mirror(axis=0) {
    const m=model.value;
    if(!m||blocked.value||!cube.value)return;
    const value=emptyDraft();
    for(const p of selection.value)value.cubes.set(slot(m,p),mirrored(cubeAt(m,p)!,m.bones[p.bone].mirror,axis));
    commit(m,value);
  }
  function packUV() {
    const m=model.value;
    if(!m||blocked.value||!cube.value)return;
    const d=packBoxes(m,selection.value);
    if(!d)return notify(msg('voxel.uvSpace'));
    commit(m,d);
  }
  function action(name:string) {
    switch(name) {
      case 'copy': clipboard=copy();break;
      case 'cut': if(cube.value&&!blocked.value){clipboard=copy();remove();}break;
      case 'paste': paste(clipboard);break;
      case 'duplicate': if(!blocked.value)paste(copy(),true);break;
      case 'selectAll': selection.value=model.value?.cubes.filter(p=>!isHidden(p)&&!isFrozen(p))??[];break;
      case 'delete': remove();break;
      case 'undo':case 'redo':docs.undoDocument(docs.current.value,name);break;
      default:return false;
    }
    return true;
  }

  watch([active,()=>animation.active],([model,motion])=>{
    if (motion && tool.value==='pivot' || model && !cube.value && tool.value==='scale') tool.value='position';
  });
  function choose(next:Tool) {
    if(active.value)tool.value=next;
    else if(next!=='pivot') {
      animation.pause();
      tool.value=next;
      if(next!=='select'&&animation.bone&&animation.channel!==next)animation.selectBone(animation.bone,next);
    }
  }
  const focus=ref(0);
  const stage=computed(()=> {
    const m=model.value;
    if (!m && !animation.clip) return;
    return {
      model:m, key:m?geometryKey.value:animation.target.kind==='model'?
        JSON.stringify([animation.target.path,animation.target.id]):animation.target.value, tool:tool.value,
      locked:m?blocked.value:animation.locked||animation.playing, local:local.value,snap:snap.value,
      skeleton:skeleton.value,wire:wire.value, hidden:hidden.value, frozen:frozen.value,method:m?appearance.value?.method:undefined,
      selection:selection.value, pick, commit, focus:focus.value,
      preview:(value?:Draft)=>{draft.value=value;}, draft:draft.value,
      bone:m?'':animation.bone, animation:m?undefined:animation,
      clip:m?undefined:animation.clip,at:m||animation.playing?undefined:animation.time,
    };
  });
  async function openMotion(file:string,clip?:string) {
    const target=path.value+'#'+id.value, name=bone.value?.name;
    await docs.open(file);
    if(docs.current.value?.path!==file)return;
    docs.current.value.sourceMode=false;
    if(clip&&animation.ids.includes(clip))animation.choice=clip;
    await nextTick();
    if(animation.path!==file)return;
    animation.bind(target);
    if(name && name!==animation.bone)animation.selectBone(name);
    reveal();
  }
  async function openModel() {
    const target=animation.target, name=animation.bone;
    if (!target.path || target.kind!=='model' || target.path.startsWith('@'))return;
    animation.pause();
    await docs.open(target.path);
    if(docs.current.value?.path!==target.path)return;
    docs.current.value.sourceMode=false;
    choice.value=target.id??'';
    await nextTick();
    const i=model.value?.names.get(name);
    if(i!==undefined)pick({bone:i});
    reveal();
  }
  return reactive({active,path,record,source,choice,id,model,locked,blocked,stage,tool,choose,local,snap,wire,
    skeleton,hidden,frozen,toggle,isHidden,isFrozen,selection,selected,face,folder,bone,cube,draft,focus,
    pick,edit,update,commit,setVector,setPivot,addBone,addCube,rename,move,mirror,action,appearance,texture,bindTexture,
    clips,swatches,openMotion,openModel,pixelImage,canRotateUV,packUV});
}
export type ModelEditor=ReturnType<typeof useModelEditor>;
export type Stage=NonNullable<ModelEditor['stage']>;
