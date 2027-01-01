import type {BlockRecord} from '../native/structureView';
import type {Block,CellRecord} from './types';
import {storageId} from '../native/containers';
import {heading} from './transform';

export const partner=(b?:BlockRecord)=>b?.container?.pair??b?.pair;
export const leader=(b:BlockRecord)=>!!(b.container?.lead||b.lead);
export function linked<T extends BlockRecord>(b:T,pair?:number,lead=leader(b)):T{
  const r={...b};
  if(b.container)r.container={...b.container};
  const fields=r.container??r;
  delete fields.pair;delete fields.lead;
  if(pair!==undefined){fields.pair=pair;if(lead)fields.lead=true;}
  return r;
}
export const pairedPlant=(b:Block)=>'upper_block_bit' in b.states&&!/pale_moss_carpet|pitcher_crop/.test(b.name);
export const bed=(b:Block)=>'head_piece_bit' in b.states;
export const faceOf=(b:Block)=>String(b.states['minecraft:cardinal_direction']??
  ('direction' in b.states?['south','west','north','east'][Number(b.states.direction)]:['down','up','north','south','west','east'][Number(b.states.facing_direction)]));
export const step=(face:string)=>({north:[0,0,-1],south:[0,0,1],east:[1,0,0],west:[-1,0,0]} as Record<string,[number,number,number]>)[face];
export const sideStep=(face:string,lead:boolean)=>step(heading(face,lead?3:1));
export function simpleRecord(name:string,index:number):CellRecord|undefined{
  const id=storageId(name);
  if(id)return {index,id,items:0,container:{stacks:[]}};
  const kind=actorKind(name);
  if(kind&&['PistonArm','Comparator','Bed','EnderChest','Music','DaylightDetector','Bell','EnchantTable','Beacon','Conduit','FlowerPot','Sign','HangingSign','Jukebox','Lectern','Banner','Skull','Beehive','Campfire','Crafter','BrewingStand','Cauldron','BrushableBlock','DecoratedPot','ChiseledBookshelf','ItemFrame','GlowItemFrame','CopperGolemStatue','Shelf','SculkSensor','CalibratedSculkSensor','SculkShrieker','SculkCatalyst','CreakingHeart','Lodestone','SporeBlossom'].includes(kind))return {index,id:kind};
}
const rules:[RegExp,string][]=[
    [/^((sticky_)?piston)$/,'PistonArm'],[/^(un)?powered_comparator$/,'Comparator'],[/^(straw_)?bed$/,'Bed'],
    [/^ender_chest$/,'EnderChest'],[/copper_chest$/,'Chest'],[/^noteblock$/,'Music'],[/^daylight_detector/,'DaylightDetector'],
    [/^bell$/,'Bell'],[/^enchanting_table$/,'EnchantTable'],[/^beacon$/,'Beacon'],[/^conduit$/,'Conduit'],
    [/^flower_pot$/,'FlowerPot'],[/hanging_sign$/,'HangingSign'],[/(standing|wall)_sign$/,'Sign'],[/^jukebox$/,'Jukebox'],
    [/^lectern$/,'Lectern'],[/_banner$/,'Banner'],[/(?:^|_)(head|skull)$/,'Skull'],[/^bee(hive|_nest)$/,'Beehive'],
    [/campfire$/,'Campfire'],[/^crafter$/,'Crafter'],[/^brewing_stand$/,'BrewingStand'],[/cauldron$/,'Cauldron'],
    [/^suspicious_(sand|gravel)$/,'BrushableBlock'],[/^decorated_pot$/,'DecoratedPot'],[/chiseled_bookshelf$/,'ChiseledBookshelf'],
    [/^frame$/,'ItemFrame'],[/^glow_frame$/,'GlowItemFrame'],[/copper_golem_statue$/,'CopperGolemStatue'],[/_shelf$/,'Shelf'],
    [/^calibrated_sculk_sensor$/,'CalibratedSculkSensor'],[/sculk_sensor$/,'SculkSensor'],[/sculk_shrieker$/,'SculkShrieker'],[/sculk_catalyst$/,'SculkCatalyst'],
    [/creaking_heart$/,'CreakingHeart'],[/^lodestone$/,'Lodestone'],[/command_block$/,'CommandBlock'],
    [/^jigsaw$/,'JigsawBlock'],[/^structure_block$/,'StructureBlock'],[/^mob_spawner$/,'MobSpawner'],
    [/^trial_spawner$/,'TrialSpawner'],[/^vault$/,'Vault'],[/^end_gateway$/,'EndGateway'],[/^end_portal$/,'EndPortal'],
    [/^(compound_creator|element_constructor|material_reducer|lab_table)$/,'ChemistryTable'],[/^moving_block$/,'MovingBlock'],
  ];
export function actorKind(name:string){
  if(!name.startsWith('minecraft:'))return;
  const id=name.slice(10);
  return storageId(name)??rules.find(([pattern])=>pattern.test(id))?.[1];
}
export const internal=(name:string)=>/^minecraft:(?:air|unknown|reserved\d*|info_update2?|client_request_placeholder_block|moving_block|(?:sticky_)?piston_arm_collision|invisible_bedrock|structure_void)$/.test(name);
export const education=(name:string)=>/^minecraft:(?:element_\d+|hard_.+|chemical_heat|underwater_torch|colored_torch_.+|compound_creator|lab_table|element_constructor|material_reducer|allow|deny|border_block|chalkboard|camera)$/.test(name);
