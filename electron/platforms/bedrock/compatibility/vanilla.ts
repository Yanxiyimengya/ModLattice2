import { msg } from '../../../i18n';
import {stackObservation,legacyVariants,type StackRole,type StackData} from './stackEvidence';
import snapshots from './snapshots.json';
import registries from './registries.json';
import { context, denied, experimental, platformIssue, release, supported, unknown,
  versionNumber, type Decision, type Experiment, type TargetLike } from './target';

export type VanillaRegistry='item'|keyof typeof registries;
const tables={item:snapshots.groups,...registries};
const members=new Map<VanillaRegistry,Map<string,number[]>>();
function membership(kind:VanillaRegistry) {
  const existing=members.get(kind);
  if (existing) return existing;
  const table=new Map<string,number[]>();
  for (const [mask,ids] of Object.entries(tables[kind])) {
    const indexes=mask.split(',').map(Number);
    for (const id of ids) table.set(id,indexes);
  }
  members.set(kind,table);
  return table;
}
// A declaration in @minecraft/vanilla-data can precede general availability.
const gates: Partial<Record<Experiment,RegExp>> = {
  update121: /^(?:mace|crafter|trial_key|vault|wind_charge|heavy_core|trial_spawner|breeze_rod|(?:bogged|breeze)_spawn_egg|(?:bolt|flow)_armor_trim_smithing_template|(?:guster|flow)_banner_pattern|(?:flow|guster|scrape)_pottery_sherd|(?:chiseled_|polished_)?tuff_.+|(?:chiseled|polished)_tuff|(?:waxed_)?(?:(?:exposed|weathered|oxidized)_)?(?:chiseled_copper|copper_(?:bulb|grate|door|trapdoor)))$/,
  bundles: /^bundle$/,
  drop2: /^(?:dried_ghast|happy_ghast(?:_spawn_egg)?|\w+_harness)$/,
  drop3: /^(?:copper_(?:axe|boots|chestplate|golem(?:_spawn_egg)?|helmet|hoe|leggings|nugget|pickaxe|shovel|sword)|(?:waxed_)?(?:(?:exposed|weathered|oxidized)_)?copper_chest)$/,
  drop2026_2: /^(?:(?:(?:polished|chiseled|potent)_)?(?:cinnabar|sulfur)(?:_.+)?)$/,
  drop2026_3: /^(?:cushion|dappled_forest|\w+_cushion|\w+_wool_(?:stairs|(?:double_)?slab)|(?:\w+_)?poplar_.+|red_shrub|shelf_mushroom|straw_bed)$/,
  drop2026_4: /^(?:frostbite(?:_spawn_egg)?|ice_ball|ice_crystal|icicle|ice_caves)$/,
};
export function vanillaDecision(input:TargetLike, name:string,kind:VanillaRegistry='item'):Decision {
  const ctx = context(input);
  const bad = platformIssue(ctx);
  if (bad) return denied(bad);
  const id = name.replace(/^minecraft:/,'');
  const indexes = membership(kind).get(id);
  const index = snapshots.targets.indexOf(ctx.version);
  const profile = release(ctx.version);
  if (!profile || !indexes || index < 0) return unknown(name,ctx.version);
  if (!indexes.includes(index)) {
    // Old aliases may still be upgraded by the game. Do not reject them solely for disappearing.
    if (index > indexes[0]) return unknown(name,ctx.version);
    return denied(msg('compatibility.vanilla',{id:name,version:ctx.version,first:snapshots.targets[indexes[0]]}),'vanilla');
  }
  if (kind==='camera') {
    if (id==='fixed_boom' && versionNumber(ctx.version)<versionNumber('1.21.70'))
      return experimental(ctx,name,'thirdPersonPresets','creator');
    if (id==='control_scheme_camera' && versionNumber(ctx.version)<versionNumber('1.21.90'))
      return experimental(ctx,name,'creatorCameras','creator');
  }
  if (kind==='block' && id==='disc_press') return unknown(name,ctx.version);
  if (kind!=='camera' && 'drop' in profile) {
    const flag = profile.drop as Experiment;
    if (gates[flag]?.test(id)) return experimental(ctx,name,flag,'drops');
  }
  return supported('vanilla');
}
// A name in a retail recipe/loot/trade is evidence for that reference role
// only. It is never added to the command registry or to authoring completions.
export function stackDecision(input:TargetLike,raw:string,role:StackRole,data?:StackData):Decision {
  const {id,key,aux,sample,flat,alias}=stackObservation(input,raw,role,data);
  const result=vanillaDecision(input,id);
  if (!result.allowed && result.status!=='unknown') return result;
  if (sample && (result.status==='unknown' || aux!==undefined && legacyVariants.has(id))) {
    const destination=flat??alias;
    if (destination) {
      const check=vanillaDecision(input,destination);
      if (!check.allowed && check.status!=='unknown') return check;
    }
    return supported('samples');
  }
  if (aux!==undefined && legacyVariants.has(id)) return unknown(key,context(input).version);
  return result;
}
const cache = new Map<string,ReadonlySet<string>>();
export function vanillaNames(input:TargetLike,kind:VanillaRegistry):ReadonlySet<string> {
  const ctx = context(input);
  const profile = release(ctx.version);
  if (platformIssue(ctx) || !profile) return new Set();
  const drop = 'drop' in profile ? profile.drop as Experiment : undefined;
  const key = kind+'/'+ctx.version + (drop && ctx.experiments?.[drop] ? '+' : '') +
    (kind==='camera'?'/'+Number(!!ctx.experiments?.thirdPersonPresets)+Number(!!ctx.experiments?.creatorCameras):'');
  let result = cache.get(key);
  if (!result) {
    const ids = new Set<string>();
    for (const name of membership(kind).keys()) if (vanillaDecision(ctx,name,kind).allowed) ids.add('minecraft:'+name);
    cache.set(key,result=ids);
  }
  return result;
}
export const vanillaItems=(input:TargetLike)=>vanillaNames(input,'item');
// Exact declared membership, before experimental gates and legacy aliases.
export function declaredVanilla(version:string,kind:VanillaRegistry) {
  const index=snapshots.targets.indexOf(version);
  return [...membership(kind)].filter(([,indexes])=>indexes.includes(index)).map(([name])=>'minecraft:'+name);
}
