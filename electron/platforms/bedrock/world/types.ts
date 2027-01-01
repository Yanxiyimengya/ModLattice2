import type {BlockRecord,SlotStack,StructureView} from '../native/structureView';
export type Vec=[number,number,number];
export type Block=StructureView['palette'][number];
export const air='minecraft:air';
export const plain=(name:string):Block=>({name,states:{},version:18095650});
export const signature=(b:Block)=>b.name+' '+b.version+' '+JSON.stringify(b.states)+' '+JSON.stringify(b.types??{})+(b.opaque?' opaque '+(b.payload??''):'');
export const protectedId=(s:string)=>/(^|:|_)(chest|barrel|shulker_box|command_block|beacon|spawner|lectern|sign|bed|door|banner|portal|jigsaw|piston|furnace|hopper|dispenser|dropper|structure_block|double_plant|tallgrass_double)$/.test(s);
export const finite=(n:number)=>Number.isSafeInteger(n)&&Math.abs(n)<=32000000;
export interface Volume {
  origin:Vec; size:Vec;
  // Cell 0 is structure void. Other cells refer to palette[cell-1].
  secondary?:Uint16Array;
  // Compatibility with v1 storage-only drafts.
  storage?:Record<number,StoredItems>;
  blockEntities?:CellRecord[];
  readOnly?:boolean;
  palette:Block[]; cells:Uint16Array; locked:Uint8Array;
}
export interface StoredItems {stacks:SlotStack[];loot?:string}
export type CellRecord=BlockRecord&{path?:string;port?:StructureView['connectors'][number]};
export type ActorEdit={record?:CellRecord;partner?:Vec};
export type Edit=[number,number,number,number,Block,(Block|null)?,(StoredItems|null)?,ActorEdit?]; // dimension, x, y, z, next
export type FaceMethods=Record<import('../blocks/materials').Face,typeof import('../blocks/materials').methods[number]>;
export interface BlockTexture {
  top:string;side:string;bottom:string;
  icon?:string;
  overlay?:string;
  renderMethods?:FaceMethods;
  elements?:import('../blocks/projectIcon').Element[];
  scene?:import('../blocks/sceneModels').SceneModels;
  images?:Record<string,string>;
}
export type Atlas=Record<string,BlockTexture>;
export interface HotbarSprites {bar:string;selection:string}
export interface Region {dim:number; x:number; z:number; radius:number}
export interface Snapshot extends Region {
  volume:Volume; id:string; name:string; dims:number[]; chunks:[number,number,number][]; warnings:number; writable:boolean;
}
export type SkyImages=Partial<Record<'sun'|'moon'|'clouds'|'still'|'flow'|'lavaStill'|'lavaFlow'|'underwater',string>>;
export type PreviewRequest={type:'archive'|'folder'}|{type:'atlas';names:string[]}|{type:'sky'}|{type:'vanillaFog';identifier:string};
export type PreviewResult=Pick<SceneResponse,'map'|'atlas'>&{sky?:SkyImages;fog?:{distance:{air?:unknown;water?:unknown}}};
export type SceneRequest=
  |{type:'project'|'archive'|'folder'}
  |{type:'region';region:Region}
  |{type:'atlas';names:string[]}
  |{type:'hotbar'}
  |{type:'textures'}
  |{type:'copy';id:string;edits:Edit[]}
  |{type:'structure';volume:Volume}
  |{type:'import'}
  |{type:'draft';id:string;hash?:string|null;edits?:Edit[]}
  |{type:'release'};
export interface SceneResponse {
  hotbar?:HotbarSprites;
  map?:Snapshot; atlas?:Atlas; structure?:StructureView; path?:string; hash?:string|null; edits?:Edit[];
}
