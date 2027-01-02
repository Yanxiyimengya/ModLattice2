import { sharedField, type JsonObject, type JsonValue, type ResourceRecord } from '../../../kernel';
import { ensure, isObject, type Path } from '../schema';
import { metadata, pointKey, read, type Document, type Point } from './schema';

type Primitive = string | number | boolean;
function scalar(value: unknown): value is Primitive {
  return typeof value === 'string' || typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER);
}

function set(root: JsonObject, path: Path, value: Primitive) {
  let obj: JsonObject | JsonValue[] = root;
  for (const [i, key] of path.entries()) {
    const leaf = i + 1 === path.length;
    const entry = leaf ? value : typeof path[i + 1] === 'number' ? [] : Object.create(null) as JsonObject;
    if (Array.isArray(obj) && typeof key === 'number') while (obj.length < key) obj.push(null);
    if (!Object.hasOwn(obj, key)) Object.defineProperty(obj, key, {
      value: entry, enumerable: true, writable: true, configurable: true
    });
    if (leaf) return;
    const next: unknown = Reflect.get(obj, key);
    ensure(isObject(next) || Array.isArray(next), 'property');
    obj = next;
  }
}

// Only map components with known meanings. Expressions inside animation channels
// stay strings. Arbitrary add-on components and unrelated large numbers remain lexical.
type Target = Pick<ResourceRecord, 'id' | 'properties'>;
type PropertyInput = Pick<Document, 'points' | 'file' | 'path'> & {
  record: Target & Pick<ResourceRecord, 'kind'>; children: Target[]; data?: unknown;
};
export function properties(row: PropertyInput, projectId: string) {
  const reserved = new Set(row.points.map(p => pointKey(p.at, p.position === 'key')));
  const map = (owner: Target, at: Path, property: Path) => {
    const value = read(row.data, at);
    const key = pointKey(at);
    if (!scalar(value) || reserved.has(key)) return;
    reserved.add(key);
    set(owner.properties, property, value);
    row.points.push({ owner: owner.id, at, position: 'value', binding: { field: 'property', property } });
  };
  function descend(owner: Target, at: Path, property: Path, data: unknown = read(row.data, at)) {
    if (Array.isArray(data)) data.forEach((v, i) => descend(owner, [...at, i], [...property, i], v));
    else if (isObject(data)) {
      for (const [key, value] of Object.entries(data)) descend(owner, [...at, key], [...property, key], value);
    } else map(owner, at, property);
  }
  const owner = row.record;
  if (row.path === metadata) {
    for (const [key, property] of [['name', 'name'], ['namespace', 'namespace'], ['minecraftVersion', 'version']]) {
      if (typeof read(row.data, [key]) === 'string') {
        const point: Point = { owner: projectId, at: [key], position: 'value', binding: { field: 'property', property: [property] } };
        row.points.push(point);
      }
    }
    return;
  }
  if(owner.kind==='particle'){
    const root=['particle_effect','components'];
    map(owner,[...root,'minecraft:particle_lifetime_expression','max_lifetime'],sharedField('particle','lifetime'));
    const color=[...root,'minecraft:particle_appearance_tinting','color'];
    if(typeof read(row.data,color)==='string')map(owner,color,sharedField('particle','color'));
  }
  if (isObject(row.data)) for (const root of Object.keys(row.data)) {
    // Add-on metadata and other tools can use the same names as component roots.
    if (root !== 'minecraft:' + owner.kind || !['item', 'entity', 'block'].includes(owner.kind)) continue;
    const components = [root, 'components'];
    const component = (name: string, field: Path, path: Path = []) => {
      const at = [...components, 'minecraft:' + name, ...path];
      if (!path.length && isObject(read(row.data, at))) at.push('value');
      map(owner, at, field);
    };
    if (owner.kind === 'item') {
      component('display_name', sharedField('item', 'displayName'));
      component('max_stack_size', sharedField('item', 'maxStackSize'));
      component('durability', sharedField('item', 'maxDurability'), ['max_durability']);
      component('damage', sharedField('item', 'damage'));
      component('glint', sharedField('item', 'glint'));
      component('hand_equipped', sharedField('item', 'handEquipped'));
      component('wearable', sharedField('item', 'armorSlot'), ['slot']);
      component('wearable', sharedField('item', 'armorProtection'), ['protection']);
      component('food', sharedField('item', 'nutrition'), ['nutrition']);
      component('food', sharedField('item', 'saturationModifier'), ['saturation_modifier']);
    } else if (owner.kind === 'block') {
      component('display_name', sharedField('block', 'displayName'));
      component('light_emission', sharedField('block', 'lightEmission'));
      component('light_dampening', sharedField('block', 'lightDampening'));
      component('friction', sharedField('block', 'friction'));
      component('destructible_by_mining', sharedField('block', 'breakTicks'), ['base_time_to_destroy']);
      component('destructible_by_mining', sharedField('block', 'breakTime'), ['seconds_to_destroy']);
    } else if (owner.kind === 'entity') {
      component('health', sharedField('entity', 'health'));
      component('health', sharedField('entity', 'maxHealth'), ['max']);
      component('movement', sharedField('entity', 'movementSpeed'));
      component('attack', sharedField('entity', 'attackDamage'), ['damage']);
      component('collision_box', sharedField('entity', 'collisionWidth'), ['width']);
      component('collision_box', sharedField('entity', 'collisionHeight'), ['height']);
      component('physics', sharedField('entity', 'gravity'), ['has_gravity']);
      component('physics', sharedField('entity', 'collision'), ['has_collision']);
      map(owner, [root, 'description', 'is_spawnable'], sharedField('entity', 'spawnable'));
      map(owner, [root, 'description', 'is_summonable'], sharedField('entity', 'summonable'));
      descend(owner, [...components, 'minecraft:type_family', 'family'], sharedField('entity', 'families'));
    }
  }
  if (owner.kind === 'recipe' && isObject(row.data)) for (const key of Object.keys(row.data).filter(key => key.startsWith('minecraft:recipe_'))) {
    map(owner, [key, 'result', 'count'], sharedField('recipe', 'resultCount'));
    descend(owner, [key, 'pattern'], sharedField('recipe', 'pattern'));
  }
  for (const def of row.file.definitions ?? []) {
    const record = def.id === owner.id ? owner : row.children.find(child => child.id === def.id);
    ensure(record, 'definition', row.path);
    if (def.registry === 'model') {
      const root = def.at.length === 1 ? def.at : def.at.slice(0, -2);
      const description = def.at.length === 1 ? root : [...root, 'description'];
      for (const [key, field] of [['texture_width', 'textureWidth'], ['texture_height', 'textureHeight'],
        ['texturewidth', 'textureWidth'], ['textureheight', 'textureHeight'],
        ['visible_bounds_width', 'visibleWidth'], ['visible_bounds_height', 'visibleHeight'],
        ['visible_bounds_offset', 'visibleOffset']] as const) descend(record, [...description, key], sharedField('model', field));
      const bones = read(row.data, [...root, 'bones']);
      if (Array.isArray(bones)) bones.forEach((bone, i) => {
        const at = [...root, 'bones', i];
        for (const key of ['name', 'parent', 'pivot', 'rotation', 'mirror', 'inflate']) {
          descend(record, [...at, key], sharedField('model', 'bones', i, key));
        }
        if (isObject(bone) && Array.isArray(bone.cubes)) bone.cubes.forEach((_, j) => {
          for (const key of ['origin', 'size', 'pivot', 'rotation', 'uv', 'mirror', 'inflate']) {
            descend(record, [...at, 'cubes', j, key], sharedField('model', 'bones', i, 'cubes', j, key));
          }
        });
      });
    } else if (['animation', 'behaviorAnimation'].includes(def.registry)) {
      const at = def.at;
      map(record, [...at, 'animation_length'], sharedField('animation', 'duration'));
      map(record, [...at, 'loop'], sharedField('animation', 'loop'));
      map(record, [...at, 'blend_weight'], sharedField('animation', 'blendWeight'));
      const bones = read(row.data, [...at, 'bones']);
      if (isObject(bones)) for (const bone of Object.keys(bones)) {
        for (const key of ['rotation', 'position', 'scale']) {
          descend(record, [...at, 'bones', bone, key], sharedField('animation', 'bones', bone, key));
        }
      }
    } else if (['controller', 'behaviorController'].includes(def.registry)) {
      map(record, [...def.at, 'initial_state'], sharedField('controller', 'initialState'));
      const states = read(row.data, [...def.at, 'states']);
      if (isObject(states)) for (const state of Object.keys(states)) {
        map(record, [...def.at, 'states', state, 'blend_transition'], sharedField('controller', 'states', state, 'blendTime'));
        descend(record, [...def.at, 'states', state, 'transitions'], sharedField('controller', 'states', state, 'transitions'));
      }
    } else if (def.registry === 'sound') {
      map(record, [...def.at, 'category'], sharedField('sound', 'category'));
      const sounds = read(row.data, [...def.at, 'sounds']);
      if (Array.isArray(sounds)) sounds.forEach((_, i) => {
        for (const key of ['volume', 'pitch', 'weight', 'stream']) {
          descend(record, [...def.at, 'sounds', i, key], sharedField('sound', 'clips', i, key));
        }
      });
    }
  }
}
