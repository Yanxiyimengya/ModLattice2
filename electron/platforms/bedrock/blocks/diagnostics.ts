import { read as readField, record, text as stringField } from '../../../serialization/values';
import { inspectNative } from '../compatibility/inspect';
import { context, type TargetLike } from '../compatibility/target';
import { capability, ruleFor } from '../compatibility/bedrock';
import { object, validId } from '../bedrock';
import { booleanVariant, componentFields, components, validField } from '../components';
import { msg, type Message } from '../../../i18n';
import {renderMethods,modernMaterial,maskedTintAllowed} from './renderMethods';
import { binding, bindings, builtinBlock, geometry, geometryId, materials, materialSlots, textureName,
  type Data, type ModelInfo } from './materials';
import { blockKey, condition, definitions, placement, stateSelection, stateValues } from './state';

export type Issue = { keys: (string | number)[]; message: Message; level: 'warning' | 'error' };
export type BlockModel = ModelInfo & { rootPath?: string };
// The desktop client may skip geometry files directly under models/.
// Preserve the model for preview, editing and faithful re-export.
export function blockModel(info: ModelInfo, path: string, pack: string): BlockModel {
  return path.startsWith(pack) && /^models\/[^/]+\.json$/i.test(path.slice(pack.length))
    ? { ...info, rootPath: path } : info;
}
export interface Resources {
  geometry: (name: string) => BlockModel[];
  texture: (key: string) => 'missing' | 'external' | 'ok';
}
const rules = components.filter(rule => rule.kind === 'block');
const triple = (v: unknown) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
export function validColor(v: unknown) {
  return typeof v === 'string' ? /^#[a-f\d]{6}$/i.test(v) :
    Array.isArray(v) && v.length === 3 && v.every(n => Number.isInteger(n) && n >= 0 && n <= 255);
}
export { boxFits } from '../compatibility/boxes';

export function diagnoseBlock(json: Data, input: TargetLike, resources?: Resources, phase: 'draft' | 'export' = 'export') {
  const issues: Issue[] = inspectNative('block',json,input).map(({path,message,level})=>({keys:path,message,level}));
  const block = json?.[blockKey], desc = readField(block,'description');
  const format = stringField(json?.format_version);
  const ctx = context(input,format);
  const pair = capability(ctx,'block.pair').allowed;
  type Path = Issue['keys'];
  function report(keys: Path, message = msg('blocks.invalid'), level: Issue['level'] = 'error') {
    if (issues.length < 128) issues.push({ keys: [blockKey, ...keys], message, level });
  }
  if (!object(block) || !object(desc) || typeof desc.identifier !== 'string' || !validId(desc.identifier)) {
    report(['description','identifier'], msg('errors.identifier'));
    if (!object(block) || !object(desc)) return issues;
  }
  const states = definitions(desc);
  const selection = stateSelection(desc, {});
  let combinations = 1;
  for (const values of states.values()) combinations *= values.length;
  if (combinations > 65536) report(['description','states'], msg('blocks.tooMany'), 'warning');
  if (desc.states !== undefined && !object(desc.states)) report(['description','states']);
  if (object(desc.states)) for (const [key, raw] of Object.entries(desc.states)) {
    if (!validId(key) || !stateValues(raw).length) report(['description','states',key], msg('blocks.invalidState'));
  }
  if (desc.traits !== undefined && !object(desc.traits)) report(['description','traits']);
  const placementRule = readField(desc.traits,placement);
  if (placementRule !== undefined) {
    const direction = record(placementRule);
    const path = ['description','traits',placement];
    if (!Array.isArray(direction?.enabled_states) || !direction.enabled_states.length) report([...path,'enabled_states']);
    if (![0,90,180,270].some(n=>n===(direction.y_rotation_offset ?? 0))) report([...path,'y_rotation_offset']);
  }
  const base = object(block.components) ? block.components : {};
  const locationWarnings: Issue[] = [];
  function checkComponents(data: unknown, path: Path) {
    if (!object(data)) return report(path);
    for (const rule of rules) {
      if (!Object.hasOwn(data, rule.key)) continue;
      const key = rule.key, v = data[key], at = [...path, key];
      if (booleanVariant(rule) && typeof v === 'boolean') continue;
      if (key === 'minecraft:map_color') {
        if (!validColor(object(v) ? v.color : v)) report(at, msg('blocks.color'));
        continue;
      }
      if (key === 'minecraft:collision_box' || key === 'minecraft:selection_box') continue;
      if (rule.fields[0].path && !object(v)) { report(at); continue; }
      const config=record(v);
      if(key==='minecraft:redstone_producer'&&config.power===undefined)report([...at,'power']);
      if(key==='minecraft:support'&&config.shape===undefined)report([...at,'shape']);
      for (const f of componentFields(rule,format??'')) {
        const value = f.path ? config[f.path] : v;
        if (value !== undefined && !validField(f,value)) {
          const range = f.path === 'rotation' ? '90° × n' : f.options?.join(' / ') ??
            (f.min === undefined ? '' : f.max === undefined ? '≥ ' + f.min : f.min + '–' + f.max);
          report(f.path ? [...at, f.path] : at, msg('blocks.field', { name: msg(f.label), range }));
        }
      }
      if (key === 'minecraft:movable' && config.sticky === 'same' && (config.movement_type ?? 'push_pull') !== 'push_pull')
        report([...at,'sticky'], msg('blocks.sticky'));
      if (key === 'minecraft:transformation') for (const pivot of ['rotation_pivot','scale_pivot']) if (pivot in config) {
        if (!triple(config[pivot])) report([...at,pivot]);
      }
    }
    const item = data['minecraft:item_visual'];
    if (item !== undefined) {
      const at = [...path,'minecraft:item_visual'];
      if (!object(item)) report(at);
      else checkAppearance(item.geometry,item.material_instances,at,true);
    }
    if (!(geometry in data || materials in data)) return;
    checkAppearance(geometry in data ? data[geometry] : base[geometry],
      materials in data ? data[materials] : base[materials],path,false,geometry in data);
  }
  function checkAppearance(geo: unknown, map: unknown, path: Path, item: boolean, explicit = true) {
    const id = geometryId(geo);
    const at = [...path,item ? 'material_instances' : materials];
    const modelAt = [...path,item ? 'geometry' : geometry];
    if (item && (geo === undefined || map === undefined)) report(path,msg('blocks.itemPair'));
    if (!id) report(modelAt, msg('preview.geometry'));
    if (readField(geo,'culling_layer') !== undefined) report([...modelAt,'culling_layer'], msg('blocks.experimental'), 'warning');
    let model: BlockModel | undefined;
    if (id && !builtinBlock(id)) {
      const models = resources?.geometry(id);
      if (models && models.length !== 1) report(modelAt, msg('preview.noModel', { id }));
      else model = models?.[0];
      if (explicit && model?.rootPath && locationWarnings.length < 128) {
        const keys = object(geo) ? [...modelAt, 'identifier'] : modelAt;
        locationWarnings.push({ keys: [blockKey, ...keys], level: 'warning',
          message: msg('blocks.modelAtRoot', { id, path: model.rootPath }) });
      }
      if (model?.invalidUV) report(modelAt, msg('preview.uv'));
      else if (model?.unsupported) report(modelAt, msg('blocks.unsupportedModel'), 'warning');
      if (model?.rotated && !capability(context(input,model.format),'geometry.uv_rotation').allowed)
        report(modelAt, msg('blocks.uvVersion',{version:ruleFor('geometry.uv_rotation')!.format!}));
    }
    if (map === undefined) return;
    if (!object(map)) return report(at);
    if (Object.keys(map).length > 64) return report(at, msg('preview.instances'));
    const required = geo === undefined && (item || pair) ? [] : materialSlots(geo,model);
    const { missing, used } = bindings(map,required);
    if (missing.length) report(at, msg('blocks.unassigned', { names: missing.join(', ') }),
      phase === 'draft' ? 'warning' : 'error');
    const rendering = new Set<string>();
    for (const [key, def] of Object.entries(map)) {
      const here = [...at,key];
      if (typeof def === 'string') {
        const ref = binding(map,key);
        if (!ref.def) report(here, msg(ref.circular ? 'preview.circular' : 'preview.unresolved', { key }));
        continue;
      }
      if (!object(def)) { report(here); continue; }
      if (def.isotropic !== undefined && typeof def.isotropic !== 'boolean') report([...here,'isotropic']);
      if (def.face_dimming !== undefined && typeof def.face_dimming !== 'boolean') report([...here,'face_dimming']);
      if(modernMaterial(ctx)&&!maskedTintAllowed(def))report([...here,'alpha_masked_tint']);
      if (def.render_method !== undefined && !renderMethods(ctx).some(method=>method===def.render_method)) report([...here,'render_method']);
      if (def.texture !== undefined && typeof def.texture !== 'string') report([...here,'texture']);
      // Structural constraints still apply to the entire native map. Only
      // slots reachable from this geometry need local texture resolution.
      if (!used.has(key)) continue;
      rendering.add(stringField(def.render_method) ?? 'opaque');
      const name = textureName(def);
      if (!name) continue; // Covered once by the list of unbound UV slots.
      const state = resources?.texture(name);
      if (state && state !== 'ok') report([...here,'texture'], msg('preview.noTexture', { name }), state === 'external' ? 'warning' : 'error');
    }
    if (rendering.size > 1) report(at,msg('blocks.renderMismatch'), 'warning');
  }
  checkComponents(block.components === undefined ? {} : block.components, ['components']);
  if (block.permutations !== undefined && !Array.isArray(block.permutations)) report(['permutations']);
  if (Array.isArray(block.permutations)) block.permutations.forEach((p: unknown, i: number) => {
    const path = ['permutations',i];
    if (!object(p)) return report(path);
    const test = condition(p.condition, selection);
    const at = [...path,'condition'];
    if (typeof p.condition !== 'string' || !p.condition.trim()) report(at);
    else if (test.unsupported) report(at, msg('blocks.partial'), 'warning');
    for (const key of test.references) if (!states.has(key))
      report(at, msg('blocks.noState', { name: key }), key.startsWith('minecraft:') ? 'warning' : 'error');
    checkComponents(p.components,[...path,'components']);
  });
  // A location warning must never displace a blocking diagnostic.
  if (issues.length < 128) issues.push(...locationWarnings.slice(0, 128 - issues.length));
  return issues;
}
