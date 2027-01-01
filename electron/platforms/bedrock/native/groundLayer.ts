import {structureCellLimit,structureIndex,type StructureView} from './structureView';

// Only store three primary-layer categories. Other palette data, contained
// inventories, entities and secondary layers do not belong in this projection.
export interface GroundData {size:number[];cells?:Uint8Array}
export function groundData(doc:StructureView):GroundData|undefined {
  const size=doc?.size;
  if (!Array.isArray(size) || size.length!==3 || !size.every(n=>Number.isSafeInteger(n)&&n>0)) return;
  const count=size[0]*size[1]*size[2];
  const data:GroundData={size:size.slice()};
  const primary=doc.layers?.[0];
  if (count>structureCellLimit || !Array.isArray(primary) || primary.length!==count || !Array.isArray(doc.palette))
    return data;
  const cells=new Uint8Array(count);
  for (let i=0;i<count;i++) {
    const n=primary[i];
    if (n===-1) continue;
    const name=Number.isInteger(n) && n>=0 && n<doc.palette.length && doc.palette[n]?.name;
    if (typeof name!=='string' || !name) return data;
    cells[i]=name==='minecraft:air'||name==='air'?1:2;
  }
  data.cells=cells;
  return data;
}

export interface GroundLayer {
  size:number[];requested:number;y:number;
  counts?:{unchanged:number;air:number;nonAir:number};stride?:number;rows?:string[];
}

export function groundLayer(data:GroundData,requested:number):GroundLayer|undefined {
  if (!Number.isSafeInteger(requested)||requested<0) return;
  const {size,cells}=data;
  const [width,height,depth]=size;
  const y=Math.min(requested,height-1);
  const layer:GroundLayer={size,requested,y};
  if (!cells) return layer;
  // Keep all counts exact. Large layers are summarized in equally sized
  // tiles with non-air taking precedence over air and unchanged cells.
  const stride=Math.ceil(Math.max(width,depth)/64);
  const rows=Array.from({length:Math.ceil(depth/stride)},()=>new Uint8Array(Math.ceil(width/stride)));
  const counts=[0,0,0];
  for (let z=0;z<depth;z++) {
    const row=rows[Math.floor(z/stride)];
    for (let x=0;x<width;x++) {
      const category=cells[structureIndex(size,x,y,z)];
      counts[category]++;
      const col=Math.floor(x/stride);
      if (category>row[col]) row[col]=category;
    }
  }
  layer.counts={unchanged:counts[0],air:counts[1],nonAir:counts[2]};
  layer.stride=stride;
  layer.rows=rows.map(row=>row.join(''));
  return layer;
}
