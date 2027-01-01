import type {Element} from '../../../electron/platforms/bedrock/blocks/projectIcon';
import type {SceneModels} from '../../../electron/platforms/bedrock/blocks/sceneModels';
import {plain,type Block} from '../../../electron/platforms/bedrock/world/types';
import {orientPart,sceneParts} from './modelPose';

const directions=['north','east','south','west'];
const floor=(texture:string):Element=>({
  from:[0,.25,0],to:[16,.25,16],faces:{up:{texture,uv:[0,0,16,16]}},
});
const rise:Element={from:[0,0,.25],to:[16,16,.25],faces:{south:{texture:'redstone_dust_line1',uv:[0,0,16,16]}}};
const wall=directions.map((_,i)=>orientPart(rise,0,i));
const floors=Array.from({length:16},(_,mask)=>floor('wire/'+mask));

// Terrain planes already use DoubleSide. Each physical surface must occur just
// once, even where the reference has mirrored backs, dots, arms and overlays.
export function wireParts(block:Block){
  let mask=0;
  const parts:Element[]=[];
  for(const [i,d] of directions.entries()){
    const connection=block.states['redstone_'+d];
    if(connection==='side'||connection==='up')mask|=1<<i;
    if(connection==='up')parts.push(wall[i]);
  }
  return [floors[mask],...parts];
}

// Match the reference's half-line UVs when only individual textures are present.
function fallback(mask:number){
  const parts:Element[]=[];
  if(!mask||(mask&5)&&(mask&10))parts.push(floor('redstone_dust_dot'));
  for(let i=0;i<4;i++)if(mask&(1<<i)){
    const half=floor('redstone_dust_line'+(i%2));
    const v=i===1||i===2?8:0;
    half.from[2]=v;half.to[2]=v+8;
    half.faces.up!.uv=[0,v,16,v+8];
    parts.push(orientPart(half,0,i%2?3:0));
  }
  return parts;
}

// Composite before mipmap generation. All sixteen signal levels share the
// same connectivity sprites and keep the existing per-vertex signal tint.
export function wireLayers(mask:number,scene?:SceneModels){
  if(!scene)return fallback(mask);
  const block=plain('minecraft:redstone_wire');
  directions.forEach((d,i)=>block.states['redstone_'+d]=mask&(1<<i)?'side':'none');
  return sceneParts(block,scene)??fallback(mask);
}

export function wireTiles(scene:SceneModels|undefined,images:Map<string,HTMLCanvasElement>,put:(key:string,image:HTMLCanvasElement)=>void){
  for(let mask=0;mask<16;mask++){
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=16;
    const g=canvas.getContext('2d')!;
    g.imageSmoothingEnabled=false;
    for(const {from,to,faces} of wireLayers(mask,scene)){
      const face=faces.up;
      if(!face)continue;
      const image=images.get(face.texture);
      if(!image)continue;
      const [u,v,U,V]=face.uv??[from[0],from[2],to[0],to[2]];
      const w=to[0]-from[0],h=to[2]-from[2],angle=face.rotation??0;
      const dx=(angle%180?h:w)/2,dy=(angle%180?w:h)/2;
      g.save();
      g.translate(from[0]+w/2,from[2]+h/2);
      g.rotate(angle*Math.PI/180);
      g.drawImage(image,u,v,U-u,V-v,-dx,-dy,2*dx,2*dy);
      g.restore();
    }
    put('wire/'+mask,canvas);
  }
}
