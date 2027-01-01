import { read as readField } from '../../../serialization/values';
import type {Element} from './projectIcon';

// Only the display lookup uses these aliases. IDs in the catalog, the document
// and exported packs always come from the selected Bedrock version.
const aliases:Record<string,string> = {
  stone_stairs:'cobblestone_stairs',bed:'red_bed', banner:'white_banner', azalea_leaves_flowered:'flowering_azalea_leaves', brick_block:'bricks', deadbush:'dead_bush',
  dirt_with_roots:'rooted_dirt', empty_map:'map', end_brick_stairs:'end_stone_brick_stairs',
  end_bricks:'end_stone_bricks', fence_gate:'oak_fence_gate', frame:'item_frame', frog_spawn:'frogspawn',
  glow_frame:'glow_item_frame', golden_rail:'powered_rail', grass_path:'dirt_path', hardened_clay:'terracotta',
  lit_pumpkin:'jack_o_lantern', lodestone_compass:'compass', magma:'magma_block', melon_block:'melon',
  mob_spawner:'spawner', nether_brick:'nether_bricks', netherbrick:'nether_brick', normal_stone_slab:'stone_slab',
  normal_stone_stairs:'stone_stairs', noteblock:'note_block', prismarine_bricks_stairs:'prismarine_brick_stairs',
  quartz_ore:'nether_quartz_ore', red_nether_brick:'red_nether_bricks', silver_glazed_terracotta:'light_gray_glazed_terracotta',
  slime:'slime_block', small_dripleaf_block:'small_dripleaf', snow_layer:'snow', snow:'snow_block',
  stonecutter_block:'stonecutter', trapdoor:'oak_trapdoor', undyed_shulker_box:'shulker_box',
  trip_wire:'tripwire',waterlily:'lily_pad', waxed_copper:'waxed_copper_block', web:'cobweb', wooden_button:'oak_button',
  wooden_door:'oak_door', wooden_pressure_plate:'oak_pressure_plate', zombie_pigman_spawn_egg:'zombified_piglin_spawn_egg',
};

export const javaBlockName=(id:string)=>Object.hasOwn(aliases,id)?aliases[id]:id.replace(/^light_block_(\d+)$/,(_,n)=>'light_'+n.padStart(2,'0'));
const clean=(name:string)=>name.replace(/^minecraft:/,'');

// Both the 128px inventory renderer and the world atlas resolve the same
// parent chain and texture variables, independently of the storage backend.
export function models(read:(key:string)=>Uint8Array|undefined) {
  const json=(key:string)=>{
    const data=read(key+'.json');
    return data && JSON.parse(Buffer.from(data).toString('utf8'));
  };
  const png=(key:string)=>read('textures/'+clean(key)+'.png');
  function model(id:string, direct?:string) {
    let ref=json('items/'+id)?.model;
    for (let i=0;i<8 && ref?.fallback;i++) ref=ref.fallback;
    const textures=new Map<string,string>();
    let elements:Element[]|undefined;
    let key=direct??(typeof ref?.model==='string'?clean(ref.model):'item/'+id);
    for (let i=0;i<16 && key;i++) {
      const current=json('models/'+key);
      if (!current) break;
      for (const [k,v] of Object.entries<unknown>(current.textures??{})) {
        const name=typeof v==='string'?v:readField(v,'sprite');
        if (!textures.has(k) && typeof name==='string') textures.set(k,name);
      }
      elements??=current.elements;
      key=typeof current.parent==='string'?clean(current.parent):'';
    }
    function resolve(name:string) {
      // Some block models (heavy_core) refer to the texture variable without '#'.
      if(!name.startsWith('#')&&textures.has(name))name='#'+name;
      for (let n=0;name.startsWith('#') && n<16;n++) name=textures.get(name.slice(1))??'';
      return clean(name);
    }
    const tint=ref?.tints?.[0];
    const color=tint?.type==='minecraft:grass'?0x81b54a:typeof tint?.value==='number'?tint.value:0xffffff;
    return {elements,color,resolve,special:ref?.model,tint};
  }
  return {model,png,state:(id:string)=>json('blockstates/'+id)};
}
