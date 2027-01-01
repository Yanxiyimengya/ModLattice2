import {read,record,text as textValue} from '../../../electron/serialization/values';
import { computed, nextTick, onBeforeUnmount, reactive, ref, shallowRef, watch, type Ref } from 'vue';
import { isController, object, patch, resourceJson, type Catalog, type Entry } from '../../../electron/platforms/bedrock/bedrock';
import { compileClip, type Clip, type QueryContext } from '../../../electron/platforms/bedrock/animation';
import { diagnostic, failure, msg, t, type Message, type Text } from '../../../electron/i18n';
import { validAlias } from '../../../electron/platforms/bedrock/animationLinks';
import { capability } from '../../../electron/platforms/bedrock/compatibility/bedrock';
import { context } from '../../../electron/platforms/bedrock/compatibility/target';
import {animate as trigger} from '../../../electron/platforms/bedrock/entities/edit';
import { aliasFor, animationOwner, bindController, directPlayback, motions } from '../../../electron/platforms/bedrock/controllers/binding';
import { controllerFindings } from '../../../electron/platforms/bedrock/controllers/diagnostics';
import { aliases, editController, editList, editState, entries, initial, root, type Controller, type Data,
  type ListEdit, type ListField, type Path, type Side } from '../../../electron/platforms/bedrock/controllers/model';
import { reset, step } from '../../../electron/platforms/bedrock/controllers/preview';
import { motionPicker } from '../animation/resources';
import type { useDocuments } from '../documents';
import type { ModelPreviews, PreviewOption } from '../modelPreviews';
import type { LogEntry } from '../consoleMessages';
import type { ActorContext } from '../entities/appearance';
import { sourceAction } from '../previewDiagnostics';
import type { GraphState } from '../nodes/types';

interface Preferences extends GraphState {
  owner?:string; model?:string; texture?:string;
  maps?: Record<string,Record<string,string>>;
}
export function useControllerEditor(project:string, session:string, docs:ReturnType<typeof useDocuments>,
  catalog:Ref<Catalog>, entry:Ref<Entry|undefined>, models:ModelPreviews, notify:(m:Text)=>void, reveal:()=>void,
  actor:Ref<ActorContext|undefined>) {
  const active = computed(() => !!docs.current.value?.model && !docs.current.value.sourceMode && isController(entry.value?.kind));
  const locked = computed(() => !active.value || !!docs.current.value?.external || !!docs.current.value?.readOnly);
  const path = computed(() => active.value ? docs.selected.value : '');
  const side = computed<Side>(() => entry.value?.kind === 'behaviorController' ? 'bp':'rp');
  function draft(path:string) {
    const doc = docs.files.find(d=>d.path === path);
    return doc?.revision && doc.model ? doc.model.getValue() : undefined;
  }
  const source = computed(() => {
    if (path.value) try { return resourceJson(draft(path.value)!) as Data; } catch { /* source mode for repair */ }
  });
  const ids = computed(() => Object.keys(source.value?.[root] ?? {}).filter(k => object(read(source.value,root,k))));
  const choice = ref('');
  const id = computed(() => ids.value.includes(choice.value) ? choice.value : ids.value[0] ?? '');
  const controller = computed<Controller|undefined>(() => {
    const value=read(source.value,root,id.value);
    if (!object(value)) return;
    return { initial_state:textValue(value.initial_state),
      states:Object.fromEntries(Object.entries(record(value.states)).filter((row):row is [string,Data]=>object(row[1]))) };
  });
  const states = computed(() => controller.value?.states ?? {});
  const names = computed(() => Object.keys(states.value).filter(key => object(states.value[key])));
  const start = computed(() => initial(controller.value));
  const selected = ref(''), edge = ref(-1), selection=ref<string[]>([]);
  const chosen=computed(()=>{
    const live=selection.value.filter(k=>names.value.includes(k));
    return live.length ? live : name.value ? [name.value] : [];
  });
  const name = computed(() => names.value.includes(selected.value) ? selected.value : names.value.includes(start.value) ? start.value : names.value[0]);
  const state = computed<Data>(() => states.value[name.value] ?? {});
  const clips = shallowRef(new Map<string,Clip>());
  const storage = computed(() => 'modlattice.controller.' + JSON.stringify([project,path.value,id.value]));
  const prefs = ref<Preferences>({});
  const followActor=ref(true),followModel=ref(true),followTexture=ref(true);
  watch(actor,()=>{followActor.value=followModel.value=followTexture.value=true;},{flush:'sync'});
  const skeleton = shallowRef<{name:string}[]>([]);
  function persist(change:Partial<Preferences>) {
    if (!active.value) return;
    if('owner' in change)followActor.value=false;
    if('model' in change)followModel.value=false;
    if('texture' in change)followTexture.value=false;
    Object.assign(prefs.value,change);
    try { localStorage.setItem(storage.value,JSON.stringify(prefs.value)); } catch { /* session-only */ }
  }
  watch(path,p => {
    choice.value = catalog.value.imports[p]?.preview ?? '';
    try { choice.value = localStorage.getItem('modlattice.controllerChoice.'+JSON.stringify([project,p])) || choice.value; } catch {}
  },{flush:'sync'});
  watch(storage,() => {
    selected.value = ''; edge.value = -1; selection.value=[]; skeleton.value = [];
    prefs.value = {};
    if (!path.value || !id.value) return;
    try {
      const data = JSON.parse(localStorage.getItem(storage.value) ?? 'null');
      if (object(data)) prefs.value = data;
      localStorage.setItem('modlattice.controllerChoice.'+JSON.stringify([project,path.value]),id.value);
    } catch {}
  },{immediate:true});
  const owners = computed(() => !active.value ? [] : catalog.value.objects.flatMap(e => {
    if (e.animationOwner?.side !== side.value) return [];
    const text = draft(e.path);
    try {
      const info = text === undefined ? e.animationOwner : animationOwner(resourceJson(text),side.value);
      return info ? [{ entry:e,info }] : [];
    } catch { return []; }
  }));
  const linkedActor=computed(()=>followActor.value && actor.value?.side===side.value ? actor.value : undefined);
  const ownerPath = computed(() => linkedActor.value?.owner ?? prefs.value.owner ?? owners.value.find(o => Object.values(o.info.animations).includes(id.value))?.entry.path ?? '');
  const owner = computed(() => owners.value.find(o => o.entry.path===ownerPath.value));
  const resources = computed(() => active.value ? motions(catalog.value.objects,side.value)
    .filter(r => r.path !== path.value).concat(ids.value.map(id => ({ id,path:path.value,label:entry.value?.label,kind:side.value==='bp'?'behaviorController' as const:'controller' as const }))) : []);
  const picker = computed(() => motionPicker(resources.value,id.value));
  const local = computed(() => prefs.value.maps?.[ownerPath.value] ?? {});
  const refs = computed<Record<string,string>>(() => Object.assign(Object.create(null),
    prefs.value.maps?.[''],local.value,owner.value?.info.animations??linkedActor.value?.refs));
  const used = computed(() => aliases(controller.value));
  const pendingAliases = computed(()=>!!owner.value && used.value.some(k=>refs.value[k] && refs.value[k]!==owner.value?.info.animations[k]));
  const suggested = computed(() => aliasFor(id.value,refs.value,used.value));
  const binding = ref(false);
  const overlap=computed(()=>owner.value?directPlayback(owner.value.info,id.value,used.value):[]);
  async function stopDirect(alias:string){
    const to=owner.value?.entry;
    if(!to?.hash||binding.value||locked.value||!overlap.value.includes(alias))return;
    const sideAtClick=side.value,controller=id.value,refs=used.value;
    binding.value=true;
    try{
      await docs.editRelated(to.path,to.hash,text=>{
        const current=animationOwner(resourceJson(text),sideAtClick);
        if(!current||current.key==='minecraft:attachable'||!directPlayback(current,controller,refs).includes(alias))
          throw failure('mob.cannotLink');
        return trigger(sideAtClick,alias,null)(text,to.path);
      });
    } catch(e){notify(diagnostic(e))}
    finally{binding.value=false}
  }
  async function apply(alias:string,animate:boolean) {
    const to = owner.value?.entry;
    if (!to?.hash || locked.value || binding.value) return;
    binding.value = true;
    try {
      const refsUsed = Object.fromEntries(used.value.map(key => {
        if (!refs.value[key]) throw failure('ac.missing',{alias:key});
        return [key,refs.value[key]];
      }));
      const plan = { side:side.value, id:id.value, alias, animate, refs:refsUsed };
      const list = resources.value;
      await docs.editRelated(to.path,to.hash,text => bindController(text,plan,list));
      notify(msg('ac.bound',{path:to.path}));
    } catch (e) { notify(diagnostic(e)); }
    finally { binding.value = false; }
  }
  function update(change:(text:string)=>string) {
    const doc = docs.current.value;
    if (!doc?.model || locked.value) return false;
    try {
      const text = doc.model.getValue(), value = change(text);
      resourceJson(value);
      docs.replaceJson(doc,text,value);
      return true;
    } catch (e) { notify(diagnostic(e)); return false; }
  }
  function field(keys:Path,value:unknown) {
    return update(text => patch(text,[root,id.value,...keys],value));
  }
  function prop(key:string,value:unknown) { field(['states',name.value,key],value); }
  function row(key:ListField,edit:ListEdit) { return update(text => editList(text,id.value,name.value,key,edit)); }
  function select(key:string,index=-1) { selected.value=key; edge.value=index; selection.value=[key]; reveal(); }
  function selectMany(keys:string[]) {
    if(!keys.length) return;
    select(keys.at(-1)!);selection.value=keys;
  }
  function disconnect(index=edge.value) {
    if (index<0) return;
    const current=entries(state.value.transitions).find(r=>r.index===index);
    if (!current?.simple) return notify(msg('ac.editSource'));
    if (row('transitions',{index})) edge.value=-1;
  }
  function removeStates(){
    const batch=chosen.value;
    if (!batch.length || batch.length>=names.value.length) return notify(msg('ac.last'));
    if (update(text=>batch.reduce((next,key)=>editState(next,id.value,key,null),text))) select(start.value);
  }
  function action(key:string){
    if (key==='selectAll') selectMany([...names.value]);
    else if (key==='delete') edge.value>=0 ? disconnect() : removeStates();
    else return false;
    return true;
  }
  function create(point?:{x:number;y:number}) {
    let key='state';
    for (let n=2; Object.hasOwn(states.value,key); n++) key='state_'+n;
    if (field(['states',key],{})) {
      if(point) persist({nodes:{...prefs.value.nodes,[key]:point}});
      select(key);
    }
  }
  function rename(next:string|null) {
    const current = name.value, pos = prefs.value.nodes?.[current];
    if (update(text=>editState(text,id.value,current,next))) {
      if (next && pos) persist({nodes:{ ...prefs.value.nodes,[next]:pos }});
      select(next ?? start.value);
    }
  }
  function removeDefinition() {
    if(ids.value.length<=1) return;
    if(owners.value.some(o=>Object.values(o.info.animations).includes(id.value))) return notify(msg('ac.inUse'));
    if(update(text=>patch(text,[root,id.value],undefined))) choice.value=ids.value[0];
  }
  function identify(next?:string) {
    const before = id.value;
    if (next === before) return;
    if (next && owners.value.some(o => Object.values(o.info.animations).includes(before))) return notify(msg('ac.inUse'));
    const prefix = before.slice(0,before.lastIndexOf('.')+1)+'controller';
    let value = next ?? prefix;
    if (!next) for (let n=2; resources.value.some(r=>r.id===value); n++) value=prefix+n;
    if (resources.value.some(r=>r.id===value)) return notify(msg('ac.invalidId'));
    const saved = prefs.value;
    if (update(text=>editController(text,next===undefined ? undefined:before,value))) {
      choice.value=value;
      if (next) void nextTick(()=>persist(saved));
    }
  }
  function choose(key:string|null,index?:number) {
    if (!key) { if (index !== undefined) row('animations',{index}); return; }
    const exact = picker.value.exact(key);
    if (!exact) return;
    const current = entries(state.value.animations).find(e=>e.index===index);
    const alias = current && !refs.value[current.name] && validAlias(current.name) ? current.name : aliasFor(exact.id,refs.value,used.value);
    const value = current?.expression !== undefined ? { [alias]:current.expression } : alias;
    if (row('animations',index === undefined ? {add:value} : {index,value}))
      persist({ maps:{...prefs.value.maps,[ownerPath.value]:{...local.value,[alias]:exact.id}} });
  }
  function changeAlias(index:number,next:string) {
    const current = entries(state.value.animations).find(e=>e.index===index);
    if (!current || next===current.name) return;
    if (!validAlias(next)) return notify(msg('assets.invalidAlias'));
    const ref = refs.value[current.name];
    if (ref && refs.value[next] && refs.value[next]!==ref) return notify(msg('ac.conflict',{alias:next}));
    if (row('animations',{index,value:current.expression===undefined ? next : {[next]:current.expression}}) && ref)
      persist({maps:{...prefs.value.maps,[ownerPath.value]:{...local.value,[next]:ref}}});
  }
  const targets = computed<PreviewOption[]>(() => {
    const options:PreviewOption[] = [{kind:'player',value:'player',label:t('motion.player')}];
    if (active.value) for (const e of catalog.value.objects) if (e.kind==='model' && !e.issue) {
      for (const geometry of e.geometry ?? []) options.push({kind:'model',label:geometry,path:e.path,id:geometry,
        value:e.path+'#'+geometry,clip:id.value,drop:e.geometry?.length===1?e.path:undefined});
    }
    return options;
  });
  const swatches = computed<PreviewOption[]>(() => catalog.value.objects.filter(e=>e.kind==='texture' && !e.issue)
    .map(e=>({kind:'texture',label:e.label,value:e.path,path:e.path})));
  const target = computed(() => {
    const look=linkedActor.value?.look;
    if(look&&followModel.value)return {...look,kind:'model' as const,label:look.id,value:look.path?look.path+'#'+look.id:'',
      texture:followTexture.value?look.texture:prefs.value.texture,image:followTexture.value?look.image:undefined,actor:true};
    const consumer = owner.value?.entry, geo = (consumer?.clientModel ?? consumer?.attachment)?.geometry;
    const option = targets.value.find(o => prefs.value.model ? o.value===prefs.value.model : geo && o.id===geo) ?? targets.value[0];
    const material = option.path && option.id ? models.index.value(option.path,option.id,id.value,consumer?.path) : undefined;
    return {...option,texture:prefs.value.texture || material?.file, method:material?.method,image:undefined,actor:false};
  });
  const modelDraft = computed(()=>target.value.actor?linkedActor.value?.look.draft:target.value.path ? draft(target.value.path) : undefined);
  watch(() => target.value.value,()=>{ skeleton.value=[]; });
  type ClipSource = { alias:string; id:string; path:string; hash?:string; text?:string };
  const sources = computed<ClipSource[]>((previous) => {
    if (!active.value || side.value==='bp') return [];
    const hashes = new Map(catalog.value.objects.map(o=>[o.path,o.hash]));
    const list = used.value.flatMap(alias=>{
      const resource = picker.value.exact(refs.value[alias]);
      if (!resource || resource.id.startsWith('controller.')) return [];
      return [{alias,id:resource.id,path:resource.path,hash:hashes.get(resource.path),text:draft(resource.path)}];
    });
    // Editing a condition or dragging a connection does not change clip data.
    return previous?.length===list.length && list.every((item,i)=>{
      const prev=previous[i];
      return item.alias===prev.alias && item.id===prev.id && item.path===prev.path && item.hash===prev.hash && item.text===prev.text;
    }) ? previous : list;
  });
  watch(sources,async (list,_,cleanup)=>{
    let stale=false;
    cleanup(()=>{ stale=true; });
    const documents = new Map<string,Promise<Data>>();
    const result = new Map<string,Clip>();
    await Promise.all(list.map(async r=>{
      try {
        if (!documents.has(r.path)) documents.set(r.path,r.text===undefined
          ? window.desktop.readDocument(session,r.path).then(f=>resourceJson(f.content)) : Promise.resolve(resourceJson(r.text)));
        const data = await documents.get(r.path)!;
        const clip=read(data,'animations',r.id);
        if (object(clip)) result.set(r.alias,compileClip(clip,textValue(data.format_version)));
      } catch { /* surface as unresolved in problems */ }
    }));
    if (!stale) clips.value=result;
  },{immediate:true});

  const stateTime = computed(()=>capability(context(catalog.value.target ?? ''),'controller.state_time').allowed);
  const queries = reactive<QueryContext>({ 'query.is_moving':0,'query.is_delayed_attacking':0,'query.is_on_ground':1,
    'query.has_target':0,'query.is_in_water':0,'query.ground_speed':0,'query.modified_move_speed':0 });
  const frame = shallowRef(reset()), playing = ref(false);
  let handle=0,last=0;
  function pause() { playing.value=false; cancelAnimationFrame(handle); handle=0; }
  function sample(delta=0,transition=false) {
    if (controller.value && object(controller.value.states))
      frame.value=step(controller.value,frame.value,delta,queries,clips.value,side.value==='bp',transition);
  }
  function enter(key=start.value) {
    pause(); frame.value=reset(controller.value,key); sample();
  }
  function advance() { pause(); sample(.05,true); }
  function tick(now:number) {
    if (!playing.value || document.hidden || !active.value) return pause();
    sample(Math.min(.1,(now-last)/1000),true);
    last=now;
    void nextTick(()=>{if (playing.value) handle=requestAnimationFrame(tick);});
  }
  function toggle() {
    if (playing.value) return pause();
    last=performance.now(); playing.value=true; handle=requestAnimationFrame(tick);
  }
  watch([controller,locked],()=>enter(),{immediate:true});
  watch([clips,queries],()=>sample());
  function visibility() { if (document.hidden) pause(); }
  document.addEventListener('visibilitychange',visibility);
  onBeforeUnmount(()=>{pause();document.removeEventListener('visibilitychange',visibility);});
  const warning=computed(()=>frame.value.warnings.join(', '));
  const problems = computed<LogEntry[]>(()=>{
    if (!active.value || !source.value) return [];
    const issues:LogEntry[] = [];
    function add(message:Message,location:string,level:'warning'|'error'='warning') {
      issues.push({id:String(issues.length),level,message,location,source:'Bedrock'});
    }
    const json = source.value;
    for (const issue of controllerFindings(side.value==='bp'?'behaviorController':'controller',json,
      context(catalog.value.target ?? '',textValue(json.format_version)),catalog.value.behaviorEngine))
      issues.push({id:String(issues.length),level:issue.level,message:issue.message,location:issue.path.join('.'),
        action:sourceAction(docs,path.value,issue.path),source:'Bedrock'});
    for(const name of overlap.value)add(msg('mob.alsoPlaying',{name}),name);
    if(warning.value)add(msg('ac.unknown',{value:warning.value}),frame.value.name);
    const known = new Set(skeleton.value.map(b=>b.name));
    for (const key of used.value) {
      const ref = refs.value[key];
      if (!ref) add(msg('ac.missing',{alias:key}),key);
      else if (ref===id.value) add(msg('ac.loop',{id:ref}),key,'error');
      else if (!picker.value.exact(ref)) add(msg('ac.resource',{id:ref}),key);
      else if (known.size) for (const bone of new Set(clips.value.get(key)?.tracks.map(tr=>tr.bone)))
        if (!known.has(bone)) add(msg('ac.bone',{id:ref,name:bone}),key);
    }
    return issues;
  });
  return reactive({active,path,locked,choice,id,ids,side,controller,stateTime,states,names,name,state,start,edge,frame,playing,queries,
    refs,pendingAliases,ownerPath,owner,owners,suggested,binding,picker,targets,swatches,target,modelDraft,skeleton,storage,prefs,linkedActor,
    problems,overlap,stopDirect,apply,persist,update,field,prop,row,select,selectMany,chosen,disconnect,action,removeStates,create,rename,identify,removeDefinition,choose,changeAlias,enter,toggle,advance,pause,notify});
}
export type ControllerEditor = ReturnType<typeof useControllerEditor>;
