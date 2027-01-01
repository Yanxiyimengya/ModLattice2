import type {Element,Side} from './projectIcon';
import type {models} from './javaModels';

type Pose={model:string;x?:number;y?:number;z?:number};
type Condition=Record<string,string>;
// Expand compound conditions once at load time. Each entry is one set of
// simultaneous comparisons, including disjunctions such as "2|3|4".
function conditions(value:unknown,depth=0):Condition[]{
  if(!value||typeof value!=='object'||Array.isArray(value)||depth>6)throw Error('Invalid condition');
  const c=value as Record<string,unknown>;
  const terms=c.AND??c.OR;
  if(!terms){
    if(Object.values(c).some(v=>typeof v!=='string'))throw Error('Invalid state');
    return [c as Condition];
  }
  if(!Array.isArray(terms)||terms.length>32)throw Error('Invalid terms');
  let out:Condition[]=c.AND?[{}]:[];
  for(const term of terms){
    const next=conditions(term,depth+1);
    if((c.AND?out.length*next.length:out.length+next.length)>128)throw Error('Too many combinations');
    out=c.AND?out.flatMap(a=>next.map(b=>({...a,...b}))):out.concat(next);
  }
  return out;
}
export type SceneModels={
  variants:Record<string,Pose>;
  multipart:{any:Condition[];apply:Pose}[];
  parts:Record<string,Element[]>;
};

// The scene keeps the Bedrock palette intact. Send only the models actually
// referenced by an equivalent Java blockstate, once for all permutations.
export function sceneModels(base:string,source:ReturnType<typeof models>,discover=true):SceneModels|undefined{
  const controls=/^(?:(?:[a-z0-9_]+_)?(?:button|pressure_plate|lightning_rod)|repeater|comparator|redstone_wire|(?:redstone_|soul_)?torch|redstone_torch_off|lever|observer|(?:sticky_)?piston|dispenser|dropper|hopper|(?:powered_|activator_|detector_)?rail|tripwire|tripwire_hook|(?:lit_)?redstone_lamp|(?:blast_)?furnace|smoker|barrel)$/;
  const directional=/^(?:icicle|amethyst_cluster|(?:small|medium|large)_amethyst_bud|(?:chipped_|damaged_)?anvil|bee_nest|beehive|(?:chain_|repeating_)?command_block|(?:soul_)?campfire|crafter|dried_ghast|end_portal_frame|end_rod|carved_pumpkin|jack_o_lantern|lectern|loom|stonecutter|vault|(?:dead_)?(?:tube|brain|bubble|fire|horn)_coral_wall_fan|[a-z_]+_glazed_terracotta|ladder)$/;
  const details=/^(?:pointed_dripstone|sulfur_spike|(?:\w+_)?(?:candle(?:_cake)?|lantern|chain)|heavy_core|(?:calibrated_)?sculk_sensor|sculk_(?:shrieker|catalyst|vein)|\w+_(?:sign|shelf|bed)|slime_block|honey_block|sniffer_egg|pale_hanging_moss|nether_portal|fire|soul_fire)$/;
  const plants=/^(?:bamboo|(?:small|big)_dripleaf|spore_blossom|(?:flowering_)?azalea|(?:tall|short|short_dry|tall_dry)_grass|large_fern|sunflower|lilac|peony|rose_bush|pitcher_plant|pink_petals|wildflowers|leaf_litter|vine|glow_lichen|cave_vines(?:_plant)?|lily_pad|seagrass|kelp|sugar_cane|mangrove_propagule|sea_pickle|(?:\w+_)?(?:sapling|fungus|coral|coral_fan|tulip))$/;
  const crops=/^(?:sweet_berry_bush|wheat|carrots|potatoes|beetroots|nether_wart|pitcher_crop|torchflower_crop|cocoa|melon_stem|pumpkin_stem)$/;
  // Catch new single-model cross plants without treating inventory sprites
  // or connection-dependent walls as ordinary world models.
  if(!controls.test(base)&&!directional.test(base)&&!details.test(base)&&!plants.test(base)&&!crops.test(base)){
    if(!discover)return;
    try{
      const state=source.state(base)?.variants?.[''];
      const key=(Array.isArray(state)?state[0]:state)?.model;
      if(typeof key!=='string'||!/^(?:minecraft:)?block\/\w+$/.test(key))return;
      const elements=source.model(base,key.replace(/^minecraft:/,'')).elements;
      if(!elements?.some(p=>p.rotation?.angle&&p.from.some((n,i)=>n===p.to[i])))return;
    }catch{return;}
  }
  const id=base.replace(/_off$/,'').replace(/^lit_/,'');
  const names=[id];
  if(id.endsWith('torch'))names.push(id.replace('torch','wall_torch'));
  if(id.endsWith('_hanging_sign'))names.push(id.replace('_hanging_sign','_wall_hanging_sign'));
  if(id==='big_dripleaf')names.push('big_dripleaf_stem');
  if(id==='seagrass')names.push('tall_seagrass');
  const variants:SceneModels['variants']={},multipart:SceneModels['multipart']=[],parts:SceneModels['parts']={};
  const pose=(p:Pose):Pose=>{
    const model=p.model.replace(/^minecraft:/,'');
    if(!/^block\/[a-z0-9_]+$/.test(model)||[p.x,p.y,p.z].some(v=>v!==undefined&&![0,90,180,270].includes(v)))throw Error('Invalid model pose');
    if(!parts[model]){
      const m=source.model(id,model);
      // Before the stalk reaches its second cell the reference deliberately
      // declares particle-only upper halves. Keep the other variants usable.
      if(!m.elements&&/^block\/pitcher_crop_top_stage_[012]$/.test(model)&&m.resolve('#particle')){
        parts[model]=[];
        return {model};
      }
      if(!m.elements?.length||m.elements.length>64||Object.keys(parts).length>=40)throw Error('Missing scene model');
      parts[model]=m.elements.map(part=>{
        const {from,to}=part;
        // A half turn about both X and Z reduces the hanging-sign chain's
        // Euler rotation to a single yaw. Keep the original pivot.
        const r=part.rotation as (Element['rotation']&{x?:number;y?:number;z?:number})|undefined;
        const rotation=r&&Math.abs(r.x??0)===180&&Math.abs(r.z??0)===180&&typeof r.y==='number'
          ?{axis:'y' as const,angle:180-r.y,origin:r.origin}:r;
        const point=(p:number[])=>Array.isArray(p)&&p.length===3&&p.every(n=>Number.isFinite(n)&&n>=-32&&n<=48);
        if(!point(from)||!point(to)||rotation&&(!point(rotation.origin)||!['x','y','z'].includes(rotation.axis)||!Number.isFinite(rotation.angle)))throw Error('Invalid element');
        const faces:Element['faces']={};
        for(const side of ['up','down','north','south','east','west'] as Side[]){
          const f=part.faces[side];
          if(!f)continue;
          const texture=m.resolve(f.texture).replace(/^block\//,'');
          if(!/^[a-z0-9_]+$/.test(texture)||f.uv&&(f.uv.length!==4||!f.uv.every(Number.isFinite)))throw Error('Invalid face');
          faces[side]={texture,uv:f.uv,rotation:f.rotation,tintindex:f.tintindex};
        }
        return {from,to,faces,rotation};
      });
    }
    return {model,x:p.x,y:p.y,z:p.z};
  };
  try{
    for(const name of names){
      const def=source.state(name);
      if(!def)continue;
      const key=names.length>1?'mount='+(name===id?'primary':'alternate'):'';
      for(const [state,p] of Object.entries<unknown>(def.variants??{})){
        const match=[key,state].filter(Boolean).join(',');
        if(!/^[\w=,]*$/.test(match))throw Error('Invalid state');
        variants[match]=pose(Array.isArray(p)?p[0]:p);
      }
      for(const entry of def.multipart??[]){
        const any=conditions(entry.when??{});
        multipart.push({any,apply:pose(Array.isArray(entry.apply)?entry.apply[0]:entry.apply)});
      }
    }
    if(Object.keys(parts).length)return {variants,multipart,parts};
  }catch{/* Keep the built-in approximation for incomplete reference packs. */}
}
