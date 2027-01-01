import { computed, markRaw, nextTick, onBeforeUnmount, reactive, ref, shallowRef, watch, type Ref } from 'vue';
import { object, resourceJson, validAnimationId, type Catalog, type Entry } from '../../../electron/platforms/bedrock/bedrock';
import { advance, compileClip, editClip, nativeRate, rateExpression, roundTime, sampleClip,
  type Address, type Channel, type Key, type Operation, type Pose, type Vec3 } from '../../../electron/platforms/bedrock/animation';
import { msg, t, type Text } from '../../../electron/i18n';
import type { ModelPreviews, PreviewOption } from '../modelPreviews';
import {suggestModel,suggestTexture} from '../../../electron/platforms/bedrock/animation/associations';
import { appearanceIndex } from '../items';
import type { useDocuments } from '../documents';
import type { ActorContext } from '../entities/appearance';
import type { LogEntry } from '../consoleMessages';
import { sourceAction } from '../previewDiagnostics';
import type { Tool } from '../voxel/model';

type Bone = { name: string; parent?: string };
export const sameTrack = (a: Pick<Address,'channel'|'bone'>, b: Pick<Address,'channel'|'bone'>) =>
  a.bone === b.bone && a.channel === b.channel;
export const sameKey = (a: Address, b: Address) => sameTrack(a,b) && a.time === b.time;
export const addressId = (a: Address) => JSON.stringify([a.bone,a.channel,a.time]);

// One shared state for the docked inspector and the center view. The Monaco
// document owns all native data and undo history. Only view state lives here.
export function useAnimationEditor(root: string, docs: ReturnType<typeof useDocuments>, catalog: Ref<Catalog>,
  entry: Ref<Entry | undefined>, models: ModelPreviews, notify: (message: Text) => void, reveal: () => void,
  actor:Ref<ActorContext|undefined>) {
  const active = computed(() => !!docs.current.value?.model && !docs.current.value.sourceMode && entry.value?.kind === 'animation');
  const path = computed(() => active.value ? docs.selected.value : '');
  const locked = computed(() => !active.value || !!(docs.current.value?.external || docs.current.value?.readOnly || docs.current.value?.saving));
  // A version belongs to one Monaco model. Closing the document releases both
  // its parsed JSON and compiled tracks, even if the path is reopened later.
  const documents = new WeakMap<object, { revision:number; json:ReturnType<typeof resourceJson> }>();
  const compiled = new WeakMap<object, ReturnType<typeof compileClip>>();
  const source = computed(() => {
    const doc = docs.current.value;
    if (!active.value || !doc?.model || !doc.revision) return;
    try {
      const hit = documents.get(doc.model);
      if (hit?.revision === doc.revision) return hit.json;
      const json = resourceJson(doc.model.getValue());
      if (object(json?.animations)) {
        documents.set(doc.model, { revision:doc.revision, json });
        return json;
      }
    } catch { /* Leave malformed source available for repair. */ }
  });
  const ids = computed(() => Object.keys(source.value?.animations ?? {}).filter(id => object(source.value.animations[id])));
  const choice = ref('');
  const id = computed(() => ids.value.includes(choice.value) ? choice.value : ids.value[0] ?? '');
  const clip = computed(() => {
    if (!id.value) return;
    const raw = source.value.animations[id.value];
    let result = compiled.get(raw);
    if (!result) {
      result = markRaw(compileClip(raw, source.value.format_version));
      compiled.set(raw,result);
    }
    return result;
  });
  const duration = computed(() => clip.value?.duration || 1);
  const range = computed(() => Math.max(duration.value, clip.value?.end ?? 0));
  const rate = computed(() => clip.value && nativeRate(clip.value.raw));
  const playing = ref(false);
  const time = ref(0);
  const speed = ref(1);
  const snap = ref(true);
  const fps = ref(20);
  const follow = ref(true);
  const bone = ref('');
  const channel = ref<Channel>('rotation');
  // One toolbar survives switching geometry and animation documents.
  const tool = ref<Tool>('position');
  const skeleton = shallowRef<Bone[]>([]);
  const perspective = ref('studio');
  const targetId = ref('');
  const fileTarget = ref('');
  const followActor=ref(true);
  watch(actor,()=>{followActor.value=true;});
  const actorLook=computed(()=>followActor.value && actor.value?.side==='rp'?actor.value.look:undefined);
  const selection = shallowRef<Address[]>([]);
  const clipboard = shallowRef<Key[]>([]);
  const allKeys = computed(() => clip.value?.tracks.flatMap(t => t.keys) ?? []);
  const selectedIds = computed(() => new Set(selection.value.map(addressId)));
  const keys = computed(() => selection.value.length ? allKeys.value.filter(key => selectedIds.value.has(addressId(key))) : []);
  const key = computed(() => keys.value.length === 1 ? keys.value[0] : undefined);
  const editableKeys=computed(()=>!!keys.value.length && !locked.value &&
    !clip.value?.tracks.some(tr=>!tr.editable && tr.keys.some(k=>selectedIds.value.has(addressId(k)))));
  const track = computed(() => clip.value?.tracks.find(t => t.bone === bone.value && t.channel === channel.value));
  const context = computed(() => ({
    'context.is_first_person': Number(perspective.value === 'first'),
    'query.is_first_person': Number(perspective.value === 'first'),
  }));
  const released = ref(false);
  const livePose = shallowRef<Pose>();
  const sample = computed(() => clip.value && !released.value
    ? sampleClip(clip.value, time.value, context.value) : { pose: {}, warnings: [] as string[] });
  const catalogTargets = computed(() => {
    const result: PreviewOption[] = [{ value:'player', label:t('motion.player'), kind:'player' }];
    const resolveItem = appearanceIndex(catalog.value);
    const items = new Map(catalog.value.objects.filter(o => o.kind==='item').map(o => [o.id,o.path]));
    for (const obj of catalog.value.objects) {
      if (obj.attachment) for (const item of obj.attachment.items) {
        const model = resolveItem(item);
        if (model?.path) result.push({ value:'item/' + item, label:t('kind.item') + ' / ' + item, kind:'item',
          ...model, locate:items.get(item), drop:items.get(item) });
      }
      if (obj.kind !== 'model' || obj.issue || !obj.geometry?.length) continue;
      const preferred = catalog.value.imports[obj.path]?.preview;
      const main = obj.geometry.find(g => g === preferred) ?? obj.geometry[0];
      for (const geometry of obj.geometry) {
        const label = obj.geometry.length > 1 ? geometry + ' / ' + obj.label : obj.label;
        result.push({ kind:'model', value:obj.path + '#' + geometry, label, path:obj.path, id:geometry,
          drop:geometry===main ? obj.path : undefined });
      }
    }
    return result;
  });
  const targets = computed(() => catalogTargets.value.map(option =>
    option.kind==='model' ? {...option,clip:id.value} : option));
  const suggestion=computed(()=>{
    if(!path.value||actorLook.value||referring(id.value).length||
      targets.value.some(t=>t.value===targetId.value||t.value===fileTarget.value))return {};
    return suggestModel(catalog.value,path.value,id.value,Object.keys(clip.value?.raw.bones??{}));
  });
  const requested = computed(() => {
    if(actorLook.value)return actorLook.value.path?actorLook.value.path+'#'+actorLook.value.id:'';
    const available = (value:string) => value && targets.value.some(o=>o.value===value);
    if (available(targetId.value)) return targetId.value;
    const owners = referring(id.value);
    const native = new Set(owners.flatMap(o=>o.attachment
      ? o.attachment.items.map(item=>'item/'+item)
      : targets.value.filter(t=>t.kind==='model' && t.id===o.clientModel?.geometry).map(t=>t.value)));
    if (native.size===1 && available([...native][0])) return [...native][0];
    // Only reuse a model chosen by the user. A different native consumer
    // or a per-clip selection always takes precedence over this fallback.
    return !owners.length && available(fileTarget.value) ? fileTarget.value : suggestion.value.value??'player';
  });
  const swatches = computed<PreviewOption[]>(()=>catalog.value.objects
    .filter(o=>o.kind==='texture'&&!o.issue)
    .map(o=>({value:o.path,path:o.path,label:o.label,kind:'texture'})));
  function bindTexture(value:string|null) {
    const {path,id,kind,actor}=target.value;
    if (kind==='model' && !actor && path && id) models.set(path,id,value);
  }
  const target = computed(() => {
    const option = targets.value.find(e => e.value === requested.value) ?? targets.value[0];
    if(actorLook.value)return {...actorLook.value,value:requested.value,label:actorLook.value.id,kind:'model' as const,
      attachment:undefined,missingTexture:undefined,nativeTexture:false,actor:true};
    const look = option.path && option.id
      ? models.index.value(option.path,option.id,id.value,option.attachment) : undefined;
    const proposed=look===undefined && option.kind==='model' && option.path && option.id
      ? suggestTexture(catalog.value,option.path,option.id) : undefined;
    return {
      ...option, texture:look?.missing ? undefined : option.texture ?? look?.file ?? proposed,image:undefined,actor:false,
      missingTexture:look?.missing ? look.file : undefined, nativeTexture:!!look?.native,
      method:option.attachment ? undefined : look?.method,
    };
  });
  const draft = computed(() => {
    if(actorLook.value)return actorLook.value.draft;
    const doc = docs.files.find(f => f.path === target.value.path);
    return doc?.dirty && doc.revision ? doc.model?.getValue() : undefined;
  });
  const bones = computed(() => {
    const list = new Map<string, Bone>();
    const tracks = new Map<string, NonNullable<typeof clip.value>['tracks']>();
    const known = new Map(skeleton.value.map(b => [b.name,b]));
    for (const tr of clip.value?.tracks ?? []) {
      list.set(tr.bone, known.get(tr.bone) ?? { name:tr.bone });
      if (!tracks.has(tr.bone)) tracks.set(tr.bone,[]);
      tracks.get(tr.bone)!.push(tr);
    }
    for (const b of skeleton.value) list.set(b.name,b);
    return [...list.values()].map(b => ({ ...b, missing: !!known.size && !known.has(b.name),
      tracks: tracks.get(b.name) ?? [] }));
  });
  const missing = computed(() => bones.value.filter(b => b.missing).map(b => b.name));
  const incomplete=computed(()=>sample.value?.warnings.join(', ')??'');
  const problems=computed<LogEntry[]>(()=>{
    if(!active.value)return [];
    if(!clip.value)return [{id:'parse',level:'error',source:'Bedrock',path:path.value,
      message:msg('assets.badClip'),action:sourceAction(docs,path.value,['animations'])}];
    const rows:LogEntry[]=[];
    function add(message:Text,...keys:string[]){
      const at=['animations',id.value,...keys];
      rows.push({id:String(rows.length),level:'warning',source:'Bedrock',location:at.join('.'),message,
        action:sourceAction(docs,path.value,at)});
    }
    if(target.value.missingTexture)add(msg('motion.missingSurface',{path:target.value.missingTexture}));
    else if(!target.value.actor && target.value.kind==='model' && !target.value.texture)
      add(msg('motion.noSurface',{id:target.value.id ?? target.value.label}));
    if(missing.value.length) {
      if (target.value.kind==='player' && targetId.value!=='player') add(msg('motion.noTarget'),'bones',missing.value[0]);
      else add(msg('motion.invalidBones',{bones:missing.value.join(', ')}),'bones',missing.value[0]);
    }
    if(incomplete.value)add(msg('motion.incomplete',{fields:incomplete.value}),'bones');
    if(clip.value.end>duration.value)add(msg('motion.range'),'animation_length');
    return rows;
  });
  function referring(name:string) {
    return catalog.value.objects.filter(o => o.kind === 'appearance' && Object.values(o.animationRefs ?? {}).includes(name));
  }
  const preference = (clip=id.value,file=path.value) => 'modlattice.animation.' + JSON.stringify([root,file,clip]);
  function bind(value: string) {
    followActor.value=false;
    targetId.value = value;
    const model = targets.value.some(o=>o.kind==='model'&&o.value===value);
    if (model) fileTarget.value=value;
    try {
      localStorage.setItem(preference(),value);
      if (model) localStorage.setItem(preference(''),value);
    } catch { /* Session only. */ }
  }
  function defaultTarget(clip=id.value,file=path.value) {
    try { return localStorage.getItem(preference(clip,file)) ?? ''; } catch { return ''; }
  }
  function previewFor(file:string,clip:string) {
    return defaultTarget(clip,file)||defaultTarget('',file);
  }

  let frame = 0, last = 0;
  function pause() {
    playing.value = false;
    cancelAnimationFrame(frame);
    frame = 0;
  }
  function tick(now: number) {
    if (!playing.value || !clip.value || document.hidden) return pause();
    const delta = Math.max(0, now - last) / 1000 * speed.value * (rate.value ?? 1);
    last = now;
    const next = advance(time.value, delta, duration.value, clip.value.loop);
    time.value = next.time;
    if (next.finished) {
      released.value = !clip.value.loop;
      pause();
    } else {
      // The pose watcher queues the camera draw in Vue's flush. Run it before
      // the next clock tick so that two samples cannot share one pending draw.
      frame = 0;
      void nextTick(() => {
        if (playing.value && !frame) frame = requestAnimationFrame(tick);
      });
    }
  }
  function toggle() {
    if (playing.value) return pause();
    if (!clip.value || rate.value === 0 || document.hidden) return;
    if (time.value >= duration.value) time.value = 0;
    released.value = false;
    playing.value = follow.value = true;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }
  function seek(at: number, revealTime = true) {
    pause();
    released.value = false;
    follow.value = revealTime;
    time.value = Math.max(0, Math.min(range.value,at));
  }
  function step(direction:number) {
    const frame = time.value * fps.value;
    const tolerance = fps.value * 1e-6;
    const next = direction > 0 ? Math.floor(frame+tolerance)+1 : Math.ceil(frame-tolerance)-1;
    seek(roundTime(next/fps.value));
  }
  function snapped(at: number) { return roundTime(snap.value ? Math.round(at * fps.value) / fps.value : at); }
  function visibility() { if (document.hidden) pause(); }
  document.addEventListener('visibilitychange', visibility);
  onBeforeUnmount(() => { pause(); document.removeEventListener('visibilitychange',visibility); });
  // Keep the playhead and addresses while visiting the geometry document.
  // Weak ownership releases this state when the underlying file is closed.
  type MotionView={time:number;bone:string;channel:Channel;selection:Address[]};
  const views=new WeakMap<object,{id:string;clips:Map<string,MotionView>}>();
  const owner=computed(()=>active.value?docs.current.value?.model:undefined);
  watch(path, value => {
    choice.value = (owner.value&&views.get(owner.value)?.id) ?? catalog.value.imports[value]?.preview ?? '';
    fileTarget.value=defaultTarget('');
    if (!value) skeleton.value = [];
  }, { flush:'sync', immediate:true });
  let saveView:(()=>void)|undefined;
  function switchView(doc:object|undefined,name:string) {
    saveView?.();
    saveView=undefined;
    let prior:MotionView|undefined;
    if(doc&&name) {
      const clips=views.get(doc)?.clips??new Map<string,MotionView>();
      views.set(doc,{id:name,clips});
      prior=clips.get(name);
      saveView=()=>clips.set(name,{time:time.value,bone:bone.value,channel:channel.value,
        selection:selection.value.map(({bone,channel,time})=>({bone,channel,time}))});
    }
    seek(prior?.time??0);
    selection.value = prior?.selection??[];
    bone.value = prior?.bone??'';
    channel.value = prior?.channel??'rotation';
    if(prior?.bone && tool.value!=='select')tool.value=prior.channel;
    targetId.value = defaultTarget();
  }
  watch(() => target.value.value, () => { pause(); skeleton.value = []; });
  watch(locked, value => { if (value) pause(); });
  // Save addresses before filtering them against the incoming clip. Its
  // computed value can invalidate before the active document changes.
  watch([owner,id,clip], ([doc,name,current],[old,previous]) => {
    if(doc!==old || name!==previous)switchView(doc,name);
    pause();
    if(!current)return;
    released.value = false;
    time.value = Math.min(range.value,time.value);
    selection.value = keys.value;
    if (key.value) {
      bone.value=key.value.bone;
      channel.value=key.value.channel;
      if (tool.value!=='select') tool.value=channel.value;
    }
  },{immediate:true});
  function focusTrack(name:string, next:Channel) {
    bone.value=name;
    channel.value=next;
    tool.value=next;
  }
  function selectBone(name: string, next?: Channel) {
    pause();
    bone.value = name;
    const current=tool.value;
    const transform=current==='select'||current==='pivot'?undefined:current;
    const tracks=clip.value?.tracks.filter(tr=>tr.bone===name);
    channel.value = next ?? tracks?.find(tr=>tr.channel===transform)?.channel ?? tracks?.[0]?.channel ?? transform ?? 'rotation';
    if (next || current!=='select') tool.value=channel.value;
    selection.value = [];
    reveal();
  }
  function selectGroup(group:Key[], primary=group[0]) {
    pause();
    selection.value=group;
    if (!primary) return;
    focusTrack(primary.bone,primary.channel);
    reveal();
  }
  function focusKey(k:Key) {
    if (!selectedIds.value.has(addressId(k))) return selectKey(k);
    focusTrack(k.bone,k.channel);
    seek(k.time,false);
    reveal();
  }
  function selectKey(k: Key, ctrl = false, shift = false) {
    const prior = keys.value;
    const anchor = selection.value.at(-1);
    selectBone(k.bone,k.channel);
    seek(k.time,false);
    if (shift && anchor) {
      const lo = Math.min(k.time,anchor.time), hi = Math.max(k.time,anchor.time);
      const inRange = allKeys.value.filter(a => a.time >= lo && a.time <= hi && (!sameTrack(anchor,k) || sameTrack(a,k)));
      selection.value = [...new Set([...prior,...inRange])];
    } else if (ctrl) selection.value = prior.some(a => sameKey(a,k)) ? prior.filter(a => !sameKey(a,k)) : [...prior,k];
    else selection.value = [k];
    const single = key.value;
    if (single) focusTrack(single.bone,single.channel);
  }
  function edit(op: Operation) {
    if (locked.value || !clip.value) return false;
    pause();
    const result = editClip(id.value,clip.value,op,context.value);
    if (result.error) { notify(msg(`motion.${result.error}`)); return false; }
    const revision = docs.current.value?.revision;
    docs.editMany(result.changes);
    if (revision === docs.current.value?.revision && result.changes.length) return false;
    const first = result.selection.find(k=>k.bone===bone.value&&k.channel===channel.value) ?? result.selection[0];
    if (first) focusTrack(first.bone,first.channel);
    selection.value = result.selection;
    released.value = false;
    return true;
  }
  function add(name = bone.value, ch = channel.value, at = time.value) {
    if (!name) return;
    const when = playing.value && snap.value ? snapped(at) : roundTime(at);
    if (edit({type:'add',bone:name,channel:ch,time:when})) { seek(when); reveal(); }
  }
  // Snapshot at pointer down. Keep the current key's exact timestamp, pre
  // value, interpolation and extension fields. Never bake an expression by accident.
  function beginTransform(ch:Channel) {
    const name=bone.value, revision=clip.value, at=time.value;
    if (!name || locked.value || !revision || playing.value) return;
    const tr=revision.tracks.find(t=>t.bone===name&&t.channel===ch);
    const existing=tr?.keys.find(k=>k.time===at);
    if (tr && (!tr.editable || existing?.post?.some(v=>typeof v!=='number'))) {
      notify(msg('motion.unsupported'));
      return;
    }
    released.value=false;
    const pose=sample.value.pose;
    const base=Object.hasOwn(pose,name)?pose[name]:{position:[0,0,0],rotation:[0,0,0],scale:[1,1,1]} as Pose[string];
    const initial=base[ch];
    let next:Vec3|undefined;
    const valid=()=>revision===clip.value&&name===bone.value&&time.value===at&&!locked.value&&!playing.value;
    return {initial,
      preview(value:Vec3) {
        if (!valid()) return;
        next=value;
        livePose.value={...pose,[name]:{...base,[ch]:value}};
      },
      finish(commit:boolean) {
        livePose.value=undefined;
        if(!commit||!next||!valid()||next.every((v,i)=>v===initial[i]))return;
        edit(existing?{type:'update',key:existing,post:next}:{type:'add',bone:name,channel:ch,time:at,value:next});
      },
    };
  }
  function jump(direction:number) {
    const keys=track.value?.keys.length?track.value.keys:allKeys.value;
    let nearest:Key|undefined;
    for(const k of keys) if((k.time-time.value)*direction>1e-7 &&
        (!nearest||(nearest.time-k.time)*direction>0))nearest=k;
    if(nearest){selectKey(nearest);follow.value=true;}
  }
  function shift(delta: number) {
    if (!keys.value.length || !delta) return;
    const start = time.value;
    if (edit({type:'move',keys:keys.value,delta})) seek(roundTime(start+delta));
  }
  function duplicate() {
    const group=keys.value;
    if (!group.length || locked.value) return;
    const end=group.reduce((max,k)=>Math.max(max,k.time),0);
    const at=roundTime((Math.floor(end*fps.value+1e-6)+1)/fps.value);
    if (edit({type:'paste',keys:group,time:at})) seek(at);
  }
  function action(name: string) {
    switch (name) {
      case 'selectAll': selectGroup(allKeys.value); break;
      case 'duplicate': duplicate(); break;
      case 'copy': case 'cut':
        if (keys.value.length) clipboard.value = keys.value;
        if (name === 'cut' && keys.value.length) edit({type:'delete',keys:keys.value});
        break;
      case 'paste': if (clipboard.value.length) edit({type:'paste',keys:clipboard.value,time:roundTime(time.value)}); break;
      case 'delete': if (keys.value.length) edit({type:'delete',keys:keys.value}); break;
      case 'undo': case 'redo': pause(); docs.undoDocument(docs.current.value,name); break;
      default: return false;
    }
    return true;
  }
  function field(name: 'animation_length'|'loop'|'anim_time_update', value: unknown) {
    if (locked.value || !clip.value) return;
    const old = clip.value.raw[name];
    const path = ['animations',id.value,name];
    const replace = old !== undefined && value !== undefined && typeof old !== typeof value;
    docs.editMany([...(replace ? [{keys:path,value:undefined}] : []),{keys:path,value}]);
  }
  function setRate(value:number) {
    if (rate.value !== undefined && value !== rate.value) field('anim_time_update', value === 1 ? undefined : rateExpression(value));
  }
  function nameClip(next: string, create = false) {
    if (locked.value || !source.value || (!create && id.value === next)) return;
    if (!validAnimationId(next) || Object.hasOwn(source.value.animations,next)
      || catalog.value.objects.some(e => e.kind === 'animation' && e.path !== path.value && e.animations?.includes(next))) return notify(msg('motion.nameError'));
    const linked = referring(id.value)[0];
    if (!create && linked) return notify(msg('motion.linked',{ path:linked.path }));
    const previous = target.value.value;
    if (create) docs.editJson(['animations',next],{animation_length:1,bones:{}});
    else docs.renameJsonKey(['animations',id.value],next);
    if (ids.value.includes(next)) {
      choice.value = next;
      bind(previous);
    }
  }
  function newClip() {
    let index = 1;
    const base = (id.value.slice(0,id.value.lastIndexOf('.')+1) || 'animation.') + 'clip';
    while (ids.value.includes(base+index) || catalog.value.objects.some(o => o.kind === 'animation' && o.animations?.includes(base+index))) index++;
    nameClip(base+index,true);
  }
  return reactive({ active,path,locked,source,choice,ids,id,clip,duration,range,rate,playing,time,speed,fps,snap,follow,bone,
    tool,channel,skeleton,perspective,selection,clipboard,selectedIds,keys,key,track,sample,context,targets,target,requested,suggestion,draft,bones,missing,problems,actorLook,
    bind,swatches,bindTexture,pause,toggle,seek,step,snapped,selectBone,selectKey,edit,add,shift,action,field,setRate,nameClip,newClip,
    editableKeys,selectGroup,focusKey,livePose,beginTransform,jump,previewFor });
}
export type AnimationEditor = ReturnType<typeof useAnimationEditor>;
