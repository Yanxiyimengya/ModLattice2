import { array, read as readField, text as stringField } from '../../../serialization/values';
import { capability,formatAtLeast } from '../compatibility/bedrock';
import {requireAllowed,versionNumber,type Context} from '../compatibility/target';
import { object, type Catalog } from '../bedrock';
import { failure } from '../../../i18n';
import { textureFile } from '../../../texture';

export const geometry = 'minecraft:geometry';
export const materials = 'minecraft:material_instances';
export const fullBlock = 'minecraft:geometry.full_block';
export const legacyFullBlock = 'minecraft:geometry.full_block_v1';
export const crossBlock = 'minecraft:geometry.cross';
export const fullCube = (id:string)=>id===fullBlock || id===legacyFullBlock;
export const builtinBlock = (id: string) => fullCube(id) || id === crossBlock;
export const rotatedDown=(id:string,format?:string)=>id===fullBlock && versionNumber(format)>=versionNumber('1.26.0');
export const faces = ['west', 'north', 'east', 'south', 'up', 'down'] as const;
export type Face = typeof faces[number];
export type Mode = 'all' | 'caps' | 'split' | 'each';
export {methods} from './renderMethods';
import {renderMethods} from './renderMethods';
export type Data = Record<string, unknown>;
export type Change = { keys: (string | number)[]; value: unknown };
export const terrainPath = (rp: string) => rp + 'textures/terrain_texture.json';
export function geometryId(input: unknown) {
  if (input === undefined) return fullBlock;
  const id = object(input) ? input.identifier : input;
  return typeof id === 'string' && id.trim() ? id : '';
}
export type CubeMode='format'|'original';
// Both names address the same six slots. Switching orientation must never
// reset material instances or clone an entire permutation.
export function cubeChanges(local:Data,base:Data,ctx:Context,mode:CubeMode,inventory=false):Change[] {
  const item='minecraft:item_visual';
  const owner=inventory?local?.[item]:local;
  const fallback=inventory?base?.[item]:base;
  const field=inventory?'geometry':geometry;
  const source=readField(owner,field)??readField(fallback,field);
  if (!object(local) || source===undefined || !fullCube(geometryId(source)) ||
      inventory&&(!object(owner)||!object(owner.material_instances)) ||
      mode!=='format' && mode!=='original') throw failure('native.cubeExpected');
  const id=mode==='original'?legacyFullBlock:fullBlock;
  if (mode==='original') requireAllowed(capability(ctx,'block.full_block_v1'));
  const path=inventory?[item,field]:[field];
  if (geometryId(source)===id) return [];
  if (object(readField(owner,field))) return [{keys:[...path,'identifier'],value:id}];
  return [{keys:path,value:object(source)?{...source,identifier:id}:id}];
}
// Count identifiers, not just files. A single .geo.json can contain duplicates.
export function geometryMatches(catalog: Catalog, id: string) {
  return catalog.objects.flatMap(row => row.kind === 'model'
    ? row.geometry?.filter(name => name === id).map(() => row) ?? [] : []);
}
export function groupOf(mode: Mode, face: Face): readonly Face[] {
  if (mode === 'all') return faces;
  if (mode === 'each') return [face];
  if (face === 'up' || face === 'down') return mode === 'caps' ? ['up','down'] : [face];
  return faces.slice(0,4);
}
// Only the initial lookup can fall back to '*'. A broken alias must not
// silently resolve to a different texture, even when a default exists.
export function binding(map: Data, key: string) {
  let slot = Object.hasOwn(map, key) ? key : '*';
  const path = new Set<string>();
  while (Object.hasOwn(map, slot) && !path.has(slot)) {
    path.add(slot);
    const def = map[slot];
    if (typeof def !== 'string') return { path, slot, def: object(def) ? def : undefined, circular: false };
    slot = def;
  }
  return { path, slot, def: undefined, circular: path.has(slot) };
}
export function material(map: Data, key: string): Data | undefined {
  return binding(map, key).def;
}
export function textureName(def?: Data): string {
  return typeof def?.texture === 'string' && def.texture.trim() ? def.texture : '';
}
export function bindings(map: Data, required: readonly string[]) {
  const used = new Set<string>();
  const missing: string[] = [];
  const slots = required.map(name => {
    const ref = binding(map, name);
    for (const key of ref.path) used.add(key);
    const texture = textureName(ref.def);
    if (!texture && (!ref.path.size || ref.def)) missing.push(name);
    return { name, texture, ...ref };
  });
  return { slots, used, missing };
}
export function mappingMode(map: Data): Mode {
  const [a,b,c,d,up,down] = faces.map(face => {
    const def = material(map, face);
    return JSON.stringify([def?.texture,def?.render_method??'opaque',def?.ambient_occlusion??1,def?.face_dimming??true,
      def?.isotropic,def?.tint_method,def?.alpha_masked_tint]);
  });
  if (a !== b || b !== c || c !== d) return 'each';
  return up !== down ? 'split' : up !== a ? 'caps' : 'all';
}
// A face may inherit '*' or point to another face via a chain of aliases.
// Edit a shared definition in place only when all its consumers are selected.
export function assignRenderMethod(map: Data, targets: readonly string[], method: string,ctx?:Context): Change[] {
  return renderMethods(ctx).includes(method)?assignMaterialSetting(map,targets,'render_method',method):[];
}
export function assignMaterialSetting(map:Data,targets:readonly string[],field:string,value:unknown,domain:readonly string[]=faces):Change[] {
  const { slots } = bindings(map, domain);
  const updates = new Set<string>();
  const overrides = new Map<string,Data>();
  for (const {name, texture, slot, def} of slots) {
    if (!texture || !def || !targets.includes(name) || (def[field] ?? (field==='render_method'?'opaque':undefined)) === value) continue;
    if (slots.every(s => s.slot !== slot || targets.includes(s.name))) updates.add(slot);
    else {
      const next={...def};
      if(value===undefined)delete next[field];
      else next[field]=value;
      overrides.set(name,next);
    }
  }
  // Keep untouched faces that reference a replaced face on their old material.
  for (const [key, alias] of Object.entries(map)) {
    if (typeof alias === 'string' && targets.includes(alias) && overrides.has(alias) && !overrides.has(key)) {
      const original = material(map,key);
      if (original) overrides.set(key,original);
    }
  }
  const changes: Change[] = [...updates].map(key => ({keys:[key,field],value}));
  for (const [key, def] of overrides) {
    if (object(map[key])) changes.push({keys:[key,field],value});
    else {
      if (typeof map[key] === 'string') changes.push({keys:[key],value:undefined});
      changes.push({keys:[key],value:def});
    }
  }
  return changes;
}
export function terrainFile(data: unknown,has?:(file:string)=>boolean) {
  if (!object(data)) return;
  let value = data.textures;
  if (Array.isArray(value)) value = value[0];
  if (object(value)) value = value.path;
  return typeof value === 'string' && value.trim() ? textureFile(value,has) : undefined;
}
// [] means an invalid local atlas record. Complex variation objects may
// refer to resources in another pack and cannot be verified as one PNG.
export function terrainFiles(record: unknown,has?:(file:string)=>boolean): (string | undefined)[] {
  if (!object(record)) return [];
  const values = Array.isArray(record.textures) ? record.textures : [record.textures];
  const files: (string | undefined)[] = [];
  for (const textures of values) {
    const file = terrainFile({ textures },has);
    if (!file && (!object(textures) || 'path' in textures)) return [];
    files.push(file);
  }
  return files;
}
const handViews = ['firstperson_righthand', 'firstperson_lefthand', 'thirdperson_righthand', 'thirdperson_lefthand'] as const;
const limits = { rotation: 360, translation: 80, scale: 4, rotation_pivot: 80, scale_pivot: 80 } as const;
type HandTransform = Partial<Record<keyof typeof limits, [number, number, number]>>;
export type HandTransforms = Partial<Record<typeof handViews[number], HandTransform>>;

// Keep only static hand poses for this geometry ID. An invalid vector must
// never feed NaN into the player rig or discard the other hand's valid pose.
function handTransforms(input: unknown) {
  if (!object(input)) return;
  const result: HandTransforms = {};
  for (const view of handViews) {
    const pose = input[view];
    if (!object(pose)) continue;
    const fields: HandTransform = {};
    for (const key of Object.keys(limits) as (keyof typeof limits)[]) {
      const value = pose[key];
      if (Array.isArray(value) && value.length === 3 && value.every(v =>
        Number.isFinite(v) && Math.abs(v) <= limits[key] && (key !== 'scale' || v >= 0)))
        fields[key] = [value[0], value[1], value[2]];
    }
    if (Object.keys(fields).length) result[view] = fields;
  }
  return Object.keys(result).length ? result : undefined;
}
export interface ModelInfo {
  legacyKey?:string; base?:string;
  meshTextures?:string[]; estimate?:boolean;
  slots: string[]; unsupported: boolean; rotated: boolean; format?: string;
  bones?: { name: string; parent?: string; slots: string[] }[];
  invalidUV?: boolean;
  handTransforms?: HandTransforms;
}
// A direction is a UV rectangle, not an implicit material name on a
// custom block. Only the built-in full block assigns directions by default.
export function uvSlot(instance?: unknown) {
  return typeof instance === 'string' && instance.trim() ? instance : '*';
}
export function materialSlots(geo: unknown, model?: ModelInfo): readonly string[] {
  const id = geometryId(geo);
  if (fullCube(id)) return faces;
  if (id === crossBlock) return ['*'];
  if (!model) return [];
  const visibility = object(geo) && geo.bone_visibility;
  if (!model.bones || !object(visibility)) return model.slots;
  const hidden = new Set(Object.keys(visibility).filter(k => visibility[k] === false));
  if (!hidden.size) return model.slots;
  // Dynamic visibility can change at runtime. Exclude only statically
  // hidden subtrees, using the same parent visibility as the scene graph.
  const children = new Map<string, string[]>();
  for (const bone of model.bones) if (bone.parent) {
    if (!children.has(bone.parent)) children.set(bone.parent, []);
    children.get(bone.parent)!.push(bone.name);
  }
  for (const name of hidden) for (const child of children.get(name) ?? []) hidden.add(child);
  const visible = new Set(model.bones.flatMap(b => hidden.has(b.name) ? [] : b.slots));
  return model.slots.filter(slot => visible.has(slot));
}
const pair = (v: unknown) => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite);
export function modelInfo(model: Data, format?: string,legacyKey?:string,base?:string): ModelInfo {
  const slots = new Set<string>();
  const bones: NonNullable<ModelInfo['bones']> = [];
  const meshes=new Set<string>();
  const names=new Set(Array.isArray(model.bones)?model.bones.map((b:unknown)=>readField(b,'name')):[]);
  let estimate=!legacyKey && (readField(model.description,'texture_width')===undefined || readField(model.description,'texture_height')===undefined);
  let count = 0, rotated = false, invalidUV = false;
  let unsupported = !Array.isArray(model.bones);
  if (Array.isArray(model.bones)) for (const bone of model.bones) {
    if (!object(bone) || bone.poly_mesh || !Array.isArray(bone.texture_meshes??[]) || !Array.isArray(bone.cubes ?? [])) { unsupported = true; continue; }
    const local = new Set<string>();
    if (bone.parent && !names.has(bone.parent)) estimate=true;
    for (const mesh of array(bone.texture_meshes)) {
      if (!object(mesh) || typeof mesh.texture!=='string') {unsupported=true;continue;}
      meshes.add(mesh.texture);
      count++;
      local.add(uvSlot());
    }
    for (const cube of array(bone.cubes)) {
      if (!object(cube)) { unsupported=true; continue; }
      count++;
      if (Array.isArray(cube?.uv)) {
        if (!pair(cube.uv)) invalidUV = true;
        local.add(uvSlot());
      } else if (object(cube?.uv)) {
        for (const name of faces) {
          const face = cube.uv[name];
          if (face === undefined) continue;
          if (!object(face) || !pair(face.uv) || (face.uv_size !== undefined && !pair(face.uv_size)) ||
              (face.material_instance !== undefined && typeof face.material_instance !== 'string') ||
              (face.uv_rotation !== undefined && (typeof face.uv_rotation!=='number' || !Number.isInteger(face.uv_rotation) || face.uv_rotation % 90 !== 0))) {
            invalidUV = true;
            continue;
          }
          if (face.uv_rotation !== undefined) rotated = true;
          local.add(uvSlot(face.material_instance));
        }
      } else if (cube && cube.uv===undefined) {
        estimate=true;
        local.add(uvSlot());
      } else unsupported = true;
    }
    for (const slot of local) slots.add(slot);
    if (typeof bone.name!=='string') unsupported=true;
    else bones.push({ name: bone.name, parent: stringField(bone.parent), slots: [...local] });
  }
  return { ...(legacyKey?{legacyKey,base}:{}), slots: [...slots], bones, invalidUV, unsupported: unsupported || !count || !slots.size || count > 2048,
    ...(meshes.size?{meshTextures:[...meshes]}:{}),...(estimate?{estimate}:{}),
    rotated, format, handTransforms: handTransforms(model.item_display_transforms) };
}
export function legacyMap(textures: unknown): Data {
  if (typeof textures === 'string') return { '*': { texture: textures } };
  if (!object(textures)) return {};
  return Object.fromEntries(faces.flatMap(face => {
    const texture = textures[face] ?? (face !== 'up' && face !== 'down' ? textures.side : undefined) ?? textures['*'];
    return typeof texture === 'string' ? [[face, { texture }]] : [];
  }));
}

// Paths here are relative to the edited components object. Localized changes
// leave raw JSON tokens (including unknown numeric literals) untouched.
export function appearanceChanges(local: Data, base: Data, format: string, mapChanges: Change[], model?: string,
    implicitCube = false): Change[] {
  const out: Change[] = [];
  const source = local[geometry] ?? base[geometry];
  const id = model ?? geometryId(source);
  if (!id) throw failure('preview.geometry');
  const replacing = model !== undefined && id !== geometryId(source);
  const previous = local[materials] ?? base[materials] ?? {};
  const cleared = mapChanges.length && mapChanges.every(c => c.keys.length === 1 && c.value === undefined)
    && Object.keys(previous).every(key => mapChanges.some(c => c.keys[0] === key));
  // Only an unadorned base cube can omit both components. An override
  // needs its own empty map to keep inherited materials from reappearing.
  const simple = !object(source) || Object.keys(source).every(k => k === 'identifier' || (replacing && k === 'bone_visibility'));
  if (implicitCube && id === fullBlock && simple && (cleared || (replacing && !mapChanges.length)))
    return [geometry, materials].map(name => ({ keys: [name], value: undefined }));
  const needsGeometry = formatAtLeast(format,'block.fullBlock') || id !== fullBlock;
  if (model !== undefined || (needsGeometry && !local[geometry])) {
    if (object(local[geometry])) {
      out.push({ keys: [geometry, 'identifier'], value: id });
      if (replacing && object(source) && 'bone_visibility' in source) out.push({ keys: [geometry,'bone_visibility'], value: undefined });
    }
    else if (id === fullBlock && !needsGeometry) out.push({ keys: [geometry], value: undefined });
    else {
      const value: Data | string = object(source) ? { ...source, identifier: id } : id;
      if (replacing && object(value)) delete value.bone_visibility;
      out.push({ keys: [geometry], value });
    }
  }
  // Replacing the geometry is a single undoable edit. Material names (even
  // '*' and 'north') belong to the old UV layout, not to the new model.
  if (replacing || (!local[materials] && (mapChanges.length || needsGeometry))) {
    out.push({ keys: [materials], value: replacing ? {} : previous });
  }
  for (const change of mapChanges) out.push({ ...change, keys: [materials, ...change.keys] });
  return out;
}
export function assignTexture(map: Data, targets: readonly string[], key: string, cube: boolean,
    required?: readonly string[]): Change[] {
  if (!targets.length || !targets.every(k => k && (!required || required.includes(k)))) return [];
  const domain = required ?? (cube ? faces : targets);
  const all = cube && faces.every(f => targets.includes(f));
  const wildcard = material(map, '*');
  const extra = (def: Data) => Object.keys(def).some(k => k !== 'texture' && k !== 'render_method');
  const next: Data = Object.assign(Object.create(null), map);
  const first = domain.map(k => material(map,k)).find(Boolean);
  const defaults: Data = { render_method: first?.render_method ?? 'opaque' };
  if (!key && (all || (required && domain.every(k => targets.includes(k) || !textureName(material(map,k)))))) {
    return Object.keys(map).map(name => ({ keys: [name], value: undefined }));
  }
  if (all && !faces.some(f => Object.hasOwn(map,f))) targets = ['*'];
  else if (all && Object.hasOwn(map,'*')) targets = ['*', ...faces.filter(f => Object.hasOwn(map,f))];

  // Split an inherited default across the remaining consumers. When '*' is
  // itself a UV slot or has cube settings to preserve, a textureless override
  // masks it until the user rebinds the cleared slot.
  const split = !key && wildcard && !targets.includes('*') && !domain.includes('*') && !(cube && extra(wildcard));
  if (split) {
    for (const name of domain) if (!targets.includes(name) && !Object.hasOwn(map,name)) next[name] = wildcard;
    delete next['*'];
  }
  for (const [name, alias] of Object.entries(map)) {
    if (typeof alias !== 'string' || targets.includes(name) || !(targets.includes(alias) || (split && alias === '*'))) continue;
    // Detach unaffected consumers before editing the shared definition.
    // Without the complete UV domain there is no safe way to do this.
    if (!required) throw failure('blocks.alias');
    const def = material(map,name);
    if (def) next[name] = def;
  }
  for (const name of targets) {
    const def = material(map,name) ?? defaults;
    if (key) next[name] = { ...def, texture: key };
    else if (wildcard && !split && name !== '*') {
      const { texture, ...settings } = def;
      next[name] = settings;
    } else delete next[name];
  }
  // Include alias targets, but discard stale faces and orphaned definitions.
  // No cleanup on reads or on grouping changes alone.
  if (required) {
    const { used } = bindings(next,required);
    for (const name of Object.keys(next)) if (!used.has(name)) delete next[name];
  }
  const changes: Change[] = [];
  for (const name of new Set([...Object.keys(map), ...Object.keys(next)])) {
    const before = Object.hasOwn(map,name) ? map[name] : undefined, after = next[name];
    if (before === after) continue;
    if (object(before) && object(after)) {
      if (before.texture !== after.texture) changes.push({ keys: [name,'texture'], value: after.texture });
    } else {
      if (before !== undefined && after !== undefined) changes.push({ keys: [name], value: undefined });
      changes.push({ keys: [name], value: after });
    }
  }
  return changes;
}
