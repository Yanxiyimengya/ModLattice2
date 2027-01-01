import {read, record, text} from '../../../serialization/values';
import { object, patch, resourceJson, type Entry, type MotionKind } from '../bedrock';
import { validAlias } from '../animationLinks';
import { failure, msg, type Message } from '../../../i18n';
import { aliases, entries, list, type Controller, type Data, type Side } from './model';

export interface Owner {
  side: Side;
  key: 'minecraft:client_entity' | 'minecraft:attachable' | 'minecraft:entity';
  id: string;
  animations: Record<string,string>;
  running: string[];
  sounds: Record<string,string>;
  particles: Record<string,string>;
  events: string[];
}
const strings = (map: unknown): Record<string,string> => Object.fromEntries(
  Object.entries(object(map) ? map : {}).filter((row):row is [string,string] => typeof row[1] === 'string'));
export function animationOwner(doc: Data, side: Side): Owner | undefined {
  const key = side === 'bp' ? 'minecraft:entity' : doc?.['minecraft:attachable'] ? 'minecraft:attachable' : 'minecraft:client_entity';
  const entity = record(doc?.[key]), desc = record(entity.description);
  if (typeof desc?.identifier !== 'string') return;
  return { side, key, id:desc.identifier, animations:strings(desc.animations), sounds:strings(desc.sound_effects),
    particles:strings(desc.particle_effects), events:Object.keys(entity.events ?? {}),
    running:entries(read(desc,'scripts','animate')).map(r => r.name) };
}

export interface MotionResource { id:string; path:string; kind:MotionKind; label?:string; issue?: Entry['issue'] }
export function motions(objects: Entry[], side: Side): MotionResource[] {
  const result: MotionResource[] = [];
  for (const { kind, path, controllers, animations, issue, label } of objects) {
    if (side === 'rp' ? kind !== 'animation' && kind !== 'controller' : kind !== 'behaviorAnimation' && kind !== 'behaviorController') continue;
    for (const id of controllers ?? animations ?? []) result.push({ id, path, kind:kind as MotionKind, issue, label });
  }
  return result;
}
export function aliasFor(id: string, refs: Record<string,string>, reserved: string[] = []) {
  const found = Object.keys(refs).find(a => refs[a] === id && validAlias(a));
  if (found) return found;
  const part = id.split('.').at(-1)!.toLowerCase().replace(/\W/g,'_').slice(0,50);
  const base = /^[a-z]/.test(part) ? part : 'clip_' + part;
  let name = base;
  for (let i=2; Object.hasOwn(refs,name) || reserved.includes(name); i++) name = base + '_' + i;
  return name;
}

// Check resolved IDs as a clip may have more than one alias. A conditional
// trigger can be intentional, so report the overlap without rewriting it.
export function directPlayback(owner:Owner,controller:string,used:string[]){
  if(!owner.running.some(k=>owner.animations[k]===controller))return [];
  const clips=new Set(used.map(k=>owner.animations[k]).filter(id=>id?.startsWith('animation.')));
  return [...new Set(owner.running.filter(k=>clips.has(owner.animations[k])))];
}

export interface ControllerBinding {
  side:Side;
  id:string;
  alias:string;
  refs:Record<string,string>;
  animate:boolean;
}
// A consumer owns all its aliases, including aliases used by nested controllers.
// The caller chooses whether to register only or also append a scripts.animate entry.
export function bindController(text: string, plan: ControllerBinding, resources: MotionResource[]) {
  const doc = resourceJson(text), owner = animationOwner(doc,plan.side);
  if (!owner || !validAlias(plan.alias)) throw failure('assets.invalidAlias');
  const desc = doc[owner.key].description, keys = [owner.key,'description'];
  if (desc.animations !== undefined && !object(desc.animations)) throw failure('errors.fieldStructure');
  if (Object.hasOwn(plan.refs,plan.alias) || !plan.id.startsWith('controller.animation.')) throw failure('assets.aliasTaken');
  const table = new Map(resources.map(r => [r.id,r]));
  for (const [alias,id] of Object.entries({ ...plan.refs, [plan.alias]:plan.id })) {
    const kind = table.get(id)?.kind;
    if (!kind || (plan.side === 'rp' ? !['controller','animation'].includes(kind) : !['behaviorController','behaviorAnimation'].includes(kind))
      || table.get(id)?.issue || resources.filter(r => r.id === id).length !== 1) throw failure('ac.resource',{id});
    if (Object.hasOwn(desc.animations ?? {},alias)) {
      if (desc.animations[alias] !== id) throw failure('assets.aliasTaken');
    } else {
      if (!validAlias(alias) || owner.running.includes(alias)) throw failure('assets.invalidAlias');
      text = patch(text,[...keys,'animations',alias],id);
    }
  }
  if (plan.animate && !owner.running.includes(plan.alias)) {
    if (desc.scripts !== undefined && !object(desc.scripts)) throw failure('assets.customTrigger');
    const rows = read(desc,'scripts','animate');
    if (rows !== undefined && !Array.isArray(rows)) throw failure('assets.customTrigger');
    const at = [...keys,'scripts','animate'];
    text = rows ? patch(text,[...at,rows.length],plan.alias) : patch(text,at,[plan.alias]);
  }
  return text;
}

// Event names are local to the entity that runs the BP timeline.
export function eventReferences(rows:unknown[]) {
  const names=new Set<string>();
  for (const row of rows.flat()) {
    const name=typeof row === 'string' && /^@s\s+(\S+)$/.exec(row.trim())?.[1];
    if (name) names.add(name);
  }
  return [...names];
}

// External and vanilla definitions can live in another pack. Report unresolved
// references without blocking export or guessing a globally unique short name.
export function linkIssues(objects: Entry[], documents: Map<Entry, Data>) {
  const issues: { path:string; message:Message }[] = [];
  if (!documents.size && !objects.some(o => o.animationOwner && Object.keys(o.animationOwner.animations).length)) return issues;
  const models = new Map(objects.flatMap(o => Object.entries(o.models ?? {})));
  for (const side of ['rp','bp'] as const) {
    const resources = new Map(motions(objects,side).map(r => [r.id, r]));
    const byPath = new Map(objects.map(o => [o.path,o]));
    for (const consumer of objects) {
      const owner = consumer.animationOwner;
      if (owner?.side !== side) continue;
      const model = consumer.clientModel ?? consumer.attachment;
      const bones = model && models.get(model.geometry)?.bones;
      const visits = new Set<string>(), stack = new Set<string>();
      const warn = (message:Message, path=consumer.path) => issues.push({ path,message });
      function check(id:string) {
        if (stack.has(id)) { warn(msg('ac.loop',{id})); return; }
        if (visits.has(id)) return;
        visits.add(id);
        const file = resources.get(id)?.path;
        const entry = file && byPath.get(file);
        if (!entry) { warn(msg('ac.resource',{id})); return; }
        const ref = (alias:string) => warn(msg('ac.unresolved',{ alias,owner:owner!.id }),entry.path);
        const controller = documents.get(entry)?.[id];
        if (!controller) {
          if (bones) for (const name of entry.animationBones?.[id] ?? [])
            if (!bones.some(b => b.name === name)) warn(msg('ac.bone',{ id,name }),entry.path);
          for (const event of entry.animationEvents?.[id] ?? [])
            if (!owner!.events.includes(event)) ref(event);
          return;
        }
        for(const name of directPlayback(owner!,id,aliases(controller)))warn(msg('mob.alsoPlaying',{name}));
        stack.add(id);
        for (const alias of aliases(controller)) {
          if (!Object.hasOwn(owner!.animations,alias)) ref(alias);
          else check(owner!.animations[alias]);
        }
        stack.delete(id);
        for (const state of Object.values(record(read(controller,'states')))) {
          if (!object(state)) continue;
          for (const [key,map] of [['particle_effects',owner!.particles],['sound_effects',owner!.sounds]] as const)
            for (const row of list(state[key])) {
              const alias = typeof row === 'string' ? row : text(read(row,'effect'));
              if (alias && !Object.hasOwn(map,alias)) ref(alias);
            }
          if (side === 'bp') for (const event of eventReferences([state.on_entry,state.on_exit]))
            if (!owner!.events.includes(event)) ref(event);
        }
      }
      for (const id of Object.values(owner.animations)) {
        if (id.startsWith('controller.animation.') || (owner.key!=='minecraft:attachable' && resources.has(id))) check(id);
      }
    }
  }
  return issues;
}
