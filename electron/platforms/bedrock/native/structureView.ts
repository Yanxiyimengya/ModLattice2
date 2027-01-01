// The editor model is a bounded projection. It is never serialized as the .mcstructure file.
export const structureCellLimit=65536;
export const structureBytes=16*1024*1024;
export const structurePath=(path:string)=>/(?:^|[\\/])structures[\\/].+\.mcstructure$/i.test(path);
export const structureBlock=(name:unknown):name is string=>typeof name==='string' &&
  /^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(name) && name.length<=255 && !name.includes('..');
export const newStructureSize=(size:unknown):size is [number,number,number]=>Array.isArray(size) &&
  size.length===3 && size.every(n=>Number.isInteger(n) && n>0 && n<=64) && size[0]*size[1]*size[2]<=structureCellLimit;
export interface StructureActor {
  identifier?:string;
  position?:number[]; // Native Pos, relative to structure_world_origin only at the viewport boundary.
  rotation?:number[];
  customName?:string;
  simple?:true;
}
export interface SlotStack {
  slot:number;name:string;count:number;damage:number;
  // Unprojected native item fields. Only the Count byte may change.
  preserve?:true;
}
export interface BlockRecord {
  index:number;id:string;loot?:number;items?:number;customName?:string;
  // LE position compound with opaque item/extension payloads intact. Never
  // serialized as a string into the game. Native writers patch typed offsets.
  native?:string;
  order?:number;
  facing?:number;
  pair?:number;
  lead?:true;
  fixed?:true;
  container?:{stacks:SlotStack[];pair?:number;lead?:true};
}
export interface StructureView {
  format_version:number;
  size:number[];
  origin:number[];
  entities:number;
  actors?:StructureActor[];
  blockEntities?:BlockRecord[];
  palette:{name:string;states:Record<string,number|string>;version:number;types?:Record<string,number>;opaque?:true;payload?:string}[];
  protected:number[];
  connectors:{index:number;name?:string;target?:string;target_pool?:string;final_state?:string;joint?:string;payload?:BlockRecord}[];
  loot:string[];
  // Projection only. Computed by comparing the complete original NBT bytes.
  layout?:true;
  // Offset-only resize is safe when all enclosing fields are accounted for
  // and there are no position-dependent records to reinterpret.
  resizable?:true;
  layers?:number[][];
}
export function structureIndex(size:number[],x:number,y:number,z:number) {
  return (x*size[1]+y)*size[2]+z;
}
export function structurePosition(size:number[],index:number) {
  return [Math.floor(index/(size[1]*size[2])),Math.floor(index/size[2])%size[1],index%size[2]];
}
export function structureText(view:StructureView) {
  // Wrap dense arrays at regular intervals to keep Monaco lines short.
  const {layers,...header}=view;
  const prefix=JSON.stringify(header,null,2);
  if (!layers) return prefix+'\n';
  const rows=layers.map(values=>{
    const lines=[];
    for (let i=0;i<values.length;i+=64) lines.push(values.slice(i,i+64).join(','));
    return '    [\n      '+lines.join(',\n      ')+'\n    ]';
  });
  return prefix.slice(0,-2)+',\n  "layers": [\n'+rows.join(',\n')+'\n  ]\n}\n';
}
