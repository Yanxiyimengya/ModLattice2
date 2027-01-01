export { nativeText } from '../composition/nativeText';
import { object } from '../bedrock';
import { type Block, type Codec, type Params, type Registry } from '../../../composition/tree';
import { msg } from '../../../i18n';
import { LocatedError } from '../../../diagnostics/issue';
import { valid,groups, marker, type Group } from './definitions';

type Path = (string | number)[];
const invalid = (field: Path) => new LocatedError(msg('loot.invalid'), { code: 'loot.invalid', field });

export function lootCodec(registry: Registry): Codec<Params> {
  function parse(data: Params, type: string, field: Path = []): Block {
    if (!object(data)) throw invalid(field);
    const node = registry.create(type, data);
    const slots = registry.get(type).slots ?? {};
    // Unknown variants are opaque leaves, including any future child structures.
    if (type.startsWith('native.')) return node;
    for (const key of Object.keys(groups) as Group[]) {
      if (!Object.hasOwn(data, key)) continue;
      if (!Object.hasOwn(slots, key) || !Array.isArray(data[key])) throw invalid([...field, key]);
      const items = data[key];
      node.slots[key] = items.map((child, index) => {
        const at = [...field, key, index];
        if (!object(child) || Array.isArray(child)) throw invalid(at);
        if (key === 'pools') return parse(child, child.tiers !== undefined ? 'native.pools' : 'pool', at);
        const tag = child[marker[key]];
        if (typeof tag !== 'string' || !tag) throw invalid([...at, marker[key]]);
        const name = tag.replace(/^minecraft:/, '');
        // Reject a known operation under the wrong marker even when entered in source.
        if (!Object.hasOwn(groups[key], name) && Object.values(groups).some(g => Object.hasOwn(g, name)))
          throw invalid([...at, marker[key]]);
        if(Object.hasOwn(groups[key],name)){
          const def=registry.get(name);
          // Preserve foreign variants and old formats as opaque leaves instead of rejecting the document.
          if(name==='random_block_state'&&(key!=='functions'||!['minecraft:sea_pickle','sea_pickle'].includes(String(data.name))||
            def.parameters?.some(p=>!valid(p,child[p.key]))))return parse(child,'native.'+key,at);
          if(def.hidden||def.parameters?.some(p=>p.control==='record'&&!valid(p,child[p.key])))
            return parse(child,'native.'+key,at);
          return parse(child,name,at);
        }
        return parse(child,'native.'+key,at);
      });
      delete node.params[key];
    }
    return node;
  }
  function write(block: Block): Params {
    const data = structuredClone(block.params);
    for (const [key, children] of Object.entries(block.slots)) data[key] = children.map(write);
    return data;
  }
  return { read: value => parse(value, 'table'), write };
}

