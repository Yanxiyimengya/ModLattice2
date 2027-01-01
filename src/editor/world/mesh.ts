import * as T from 'three';
import {structureIndex} from '../../../electron/platforms/bedrock/native/structureView';
import type {Volume} from '../../../electron/platforms/bedrock/world/types';
import {waterSurface,waterFlow,waterHeight,waterSkylight,type Surface} from './water';
import {tilesAcross} from './terrainAtlas';
import type {Tiles} from './tiles';
import {coversFace,neighbor,partsAt,shape,shapeAt,type Shape} from './shape';
import {terrainSlots} from './terrainMaterials';
import {elementTransform} from './elementTransform';
import type {Element} from '../../../electron/platforms/bedrock/blocks/projectIcon';

// Corners wind counterclockwise. The UV origin is the lower-left of each face.
const faces=[
  [[1,0,1],[1,0,0],[1,1,0],[1,1,1]],
  [[0,0,0],[0,0,1],[0,1,1],[0,1,0]],
  [[0,1,1],[1,1,1],[1,1,0],[0,1,0]],
  [[0,0,0],[1,0,0],[1,0,1],[0,0,1]],
  [[0,0,1],[1,0,1],[1,1,1],[0,1,1]],
  [[1,0,0],[0,0,0],[0,1,0],[1,1,0]],
];
// Cardinal shade in display space, converted for Three's linear lighting.
// Keep opposite faces equal. The sun and the light map supply directional variation.
const brightness=[.6,.6,1,.5,.8,.8].map(c=>Math.pow(c,2.2));
const crossed=[
  [[0,0,0],[1,0,1],[1,1,1],[0,1,0]],
  [[1,0,0],[0,0,1],[0,1,1],[1,1,0]]
];
function rectangle({from:[x,y,z],to:[X,Y,Z]}:Element,f:number){
  if(f===0)return [16-Z,16-Y,16-z,16-y];
  if(f===1)return [z,16-Y,Z,16-y];
  if(f===2)return [x,z,X,Z];
  if(f===3)return [x,16-Z,X,16-z];
  return f===4?[x,16-Y,X,16-y]:[16-X,16-Y,16-x,16-y];
}
const emitter=/:(glowstone|sea_lantern|torch|lantern|shroomlight|soul_lantern|soul_torch)$/;
const translucent=/^minecraft:(?:\w+_stained_glass(?:_pane)?|tinted_glass|slime(?:_block)?|honey_block|ice|frosted_ice|portal)$/;
function mapping(s:Shape,element:Element,face:number,tiles:Tiles){
  const side=s.faces[face],k=side==='up'?1:side==='down'?2:0;
  const spec=element.faces[side];
  if(!spec&&Object.keys(element.faces).length)return;
  const mat=s.material;
  const variant=spec?mat?.variants.get(spec.texture):undefined;
  const a=variant?.[0]??mat?.base[k*2]??tiles.fallback[0],b=variant?.[1]??mat?.base[k*2+1]??tiles.fallback[1];
  const [u0,v0,u1,v1]=spec?.uv??rectangle(element,face);
  const pillar=s.block.states.pillar_axis;
  const across=pillar==='x'&&face>=2||pillar==='z'&&face<2;
  const rotation=(spec?.rotation??0)/90+Number(across);
  const tx=a*tilesAcross,ty=b*tilesAcross;
  const merge=s.solid&&!element.rotation&&!rotation&&u0===0&&v0===0&&u1===16&&v1===16&&
    !!tiles.opaque?.[ty*tilesAcross+tx];
  const method=mat?.renderMethods?.[side]??(translucent.test(s.block.name)?'blend':undefined);
  return {spec,a,b,u0,v0,u1,v1,rotation,tx,ty,merge,method};
}
type PaletteShape=Shape & {emits:boolean; cube?:ReturnType<typeof mapping>[]};
export function paletteShapes(v:Volume,tiles:Tiles,previous?:(PaletteShape|undefined)[]){
  return [undefined,...v.palette.map((block,i)=>{
    if(block.name==='minecraft:air')return;
    const material=tiles.uv.get(block.name),prior=previous?.[i+1];
    // Edits append palette entries. Late atlas arrivals replace the material.
    if(prior?.block===block && prior.material===material)return prior;
    const s=shape(block,material);
    // A cube with cutouts cannot hide its neighbor, even when a reference
    // model is missing.
    if(s.solid&&material&&!material.renderMethods&&tiles.opaque){
      s.solid=faces.every((_,f)=>{
        const info=mapping(s,s.parts[0],f,tiles);
        return !!info&&!!tiles.opaque[info.ty*tilesAcross+info.tx];
      });
    }
    const cube=s.solid&&!s.gate&&!s.chest&&!s.shulker&&!s.parts[0].rotation&&!s.cross&&!s.water&&!s.lava&&
      !block.name.startsWith('minecraft:light_block_')&&!('weirdo_direction' in block.states)
      ? faces.map((_,f)=>mapping(s,s.parts[0],f,tiles)) : undefined;
    return Object.assign(s,{emits:emitter.test(block.name)||block.name.endsWith('candle')&&!!block.states.lit,cube});
  })];
}
export function buildChunk(v:Volume,tiles:Tiles,cut:number,x0:number,z0:number,shapes:(PaletteShape|undefined)[]=paletteShapes(v,tiles)){
  const [sx,sy,sz]=v.size,stride=sy*sz,cells=v.cells;
  const step=tiles.step/16;
  const positions:number[]=[],uv:number[]=[],colors:number[]=[];
  const batches:number[][]=[];
  const tint:number[]=[],tileInfo:number[]=[],emitters:T.Vector3[]=[];
  const vertex=new T.Vector3();
  const planes=new Map<number,Uint16Array>();
  const clearSide=(f:number,x:number,y:number,z:number)=>
    f===0?x===sx-1:f===1?x===0:f===2?y===cut:f===3?y===0:f===4?z===sz-1:z===0;
  function opaque(x:number,y:number,z:number){
    return x>=0&&x<sx&&y>=0&&y<=cut&&z>=0&&z<sz&&!!shapes[cells[x*stride+y*sz+z]]?.solid;
  }
  // Sample the two adjacent blocks and the diagonal outside this vertex.
  // Integer volume coordinates continue across chunk boundaries and respect cut planes.
  function occlusion(x:number,y:number,z:number,face:number,p:number[]){
    const dx=p[0]?1:-1,dy=p[1]?1:-1,dz=p[2]?1:-1;
    let a,b;
    if(face<2){a=opaque(x+dx,y+dy,z);b=opaque(x+dx,y,z+dz);}
    else if(face<4){a=opaque(x+dx,y+dy,z);b=opaque(x,y+dy,z+dz);}
    else {a=opaque(x+dx,y,z+dz);b=opaque(x,y+dy,z+dz);}
    const count=Number(a)+Number(b)+Number(a&&b||opaque(x+dx,y+dy,z+dz));
    const shade=1-count*.16;
    return shade*shade;
  }
  // The two storages share one liquid surface. Do not draw internal walls
  // between a waterlogged block and another wet cell at the same level.
  function wetNeighbor(i:number,x:number,y:number,z:number,f:number){
    return !!shapes[neighbor(v,i,x,y,z,cut,f)]?.water||
      !!v.secondary&&!!shapes[neighbor(v,i,x,y,z,cut,f,v.secondary)]?.water;
  }
  function collect(x:number,y:number,z:number,face:number,id:number){
    const axis=face>>1,layer=axis===0?x-x0:axis===1?y&15:z-z0;
    const key=((y>>4)*6+face)*16+layer;
    const u=axis===0?z-z0:x-x0,v=axis===1?z-z0:y&15;
    let ids=planes.get(key);
    if(!ids){ids=new Uint16Array(256);planes.set(key,ids);}
    ids[v*16+u]=id;
  }
  function quad(corners:number[][],x:number,y:number,z:number,s:Shape,element:Element,face:number,light:number,surface?:Surface,spanU=1,spanV=1,merged=false,info=mapping(s,element,face,tiles)){
    if(!info)return;
    // 1 grass, 2 leaves, 3 still, 4 emitter, 5 flow.
    const tag=face===2&&/^minecraft:(grass|grass_block)$/.test(s.block.name)?1:
      /leaves$/.test(s.block.name)?2:emitter.test(s.block.name)?4:0;
    const {spec,a,b,u0,v0,u1,v1,rotation,tx,ty,method}=info;
    const i=positions.length/3,lo=element.from,hi=element.to;
    const plane=s.cross||lo[face>>1]===hi[face>>1];
    const shade=coversFace(s,face)&&tag!==4;
    // Batch whole opaque sprites by section, face direction and plane.
    // A different material, water shade or AO gradient terminates the run.
    const axis=face>>1;
    if(!merged&&info.merge&&light===brightness[face]&&
       (clearSide(face,x,y,z)||corners.every(p=>occlusion(x,y,z,face,p)===1))){
      collect(x,y,z,face,cells[x*stride+y*sz+z]);
      return;
    }
    const dx=axis===0?1:spanU,dy=axis===1?1:spanV,dz=axis===0?spanU:axis===1?spanV:1;
    const first=colors.length;
    let liquidTag=0,cos=.25,sin=0;
    if(surface){
      const angle=face===2?waterFlow(v,shapes,x,y,z,s.lava):undefined;
      liquidTag=face===3||face===2&&angle===undefined?3:5;
      if(angle!==undefined){
        cos=.25*Math.cos(angle);sin=.25*Math.sin(angle);
      }
    }
    const transform=element.rotation&&elementTransform(element);
    for(let n=0;n<4;n++){
      const p=corners[n],j=(n+rotation)%4;
      const elevation=surface&&p[1]?surface[p[2]?p[0]:3-p[0]]:(p[1]?hi:lo)[1]/16;
      const u=(p[0]?hi:lo)[0]/16,vv=(p[2]?hi:lo)[2]/16;
      if(transform){
        const at=vertex.set(16*u,16*elevation,16*vv).applyMatrix4(transform);
        positions.push(x+at.x/16,y+at.y/16,z+at.z/16);
      }else positions.push(x+u*dx,y+elevation*dy,z+vv*dz);
      tileInfo.push(tx,ty,spanU,spanV);
      const value=shade&&!merged?light*occlusion(x,y,z,face,p):light;
      if(s.block.name==='minecraft:redstone_wire'&&spec?.texture!=='redstone_dust_overlay')colors.push(value*(.24+.76*Number(s.block.states.redstone_signal??0)/15),value*.015,value*.01);
      else colors.push(value,value,value);
      tint.push(liquidTag||tag);
      if(liquidTag===3)uv.push(u,vv);
      else if(liquidTag===5){
        if(face===2){
          const du=2*u-1,dv=2*vv-1;
          uv.push(.5+du*cos+dv*sin,.5+dv*cos-du*sin);
        }else uv.push((face===0?1-vv:face===1?vv:face===4?u:1-u)*.5,(1-elevation)*.5);
      }else uv.push(a+(j===1||j===2?u1:u0)*step,b+(16-(j<2?v1:v0))*step);
    }
    // Reference quads can already specify both faces with different UVs.
    // Drawing those double sided would put two competing textures on top.
    const paired=plane&&!!element.faces[s.faces[face^1]];
    const slot=s.lava?terrainSlots.lava:s.water?terrainSlots.water:method?terrainSlots[method]:plane&&!paired?terrainSlots.plane:terrainSlots.standard;
    const indices=batches[slot]??=[];
    if((surface&&face===2)||(shade&&colors[first]+colors[first+6]>colors[first+3]+colors[first+9]))
      indices.push(i,i+1,i+3,i+1,i+2,i+3);
    else indices.push(i,i+1,i+2,i,i+2,i+3);
  }
  const steps=[stride,-stride,sz,-sz,1,-1];
  const secondary=v.secondary;
  for(let x=x0;x<Math.min(x0+16,sx);x++)for(let z=z0;z<Math.min(z0+16,sz);z++){
    let i=structureIndex(v.size,x,0,z);
    for(let y=0;y<=cut;y++,i+=sz){
      const id=cells[i],base=shapes[id];
      const overlay=secondary && shapes[secondary[i]];
      if(!base&&!overlay?.water)continue;
      if(base?.emits&&emitters.length<4)emitters.push(new T.Vector3(x+.5,y+1.15,z+.5));
      // The common cube path does no string, UV or shape work per voxel.
      // Collect flat borders immediately. Interior faces still sample AO,
      // neighboring liquid depth and the secondary storage exactly as before.
      if(base?.cube&&!overlay?.water){
        if(x>0&&z>0&&y>0&&x+1<sx&&z+1<sz&&y<cut&&
           shapes[cells[i+sz]]?.solid&&shapes[cells[i-sz]]?.solid&&
           shapes[cells[i+1]]?.solid&&shapes[cells[i-1]]?.solid&&
           shapes[cells[i+stride]]?.solid&&shapes[cells[i-stride]]?.solid)continue;
        for(let f=0;f<6;f++){
          const edge=clearSide(f,x,y,z),at=i+steps[f];
          const adjacent=edge?undefined:shapes[cells[at]];
          if(adjacent?.solid)continue;
          const info=base.cube[f];
          if(!info)continue;
          if(edge&&info.merge){collect(x,y,z,f,id);continue;}
          let light=brightness[f];
          if(!edge&&(adjacent?.water||secondary&&shapes[secondary[at]]?.water))
            light*=waterSkylight(v,shapes,at,f===2?y+1:f===3?y-1:y,cut);
          quad(faces[f],x,y,z,base,base.parts[0],f,light,undefined,1,1,false,info);
        }
        continue;
      }
      const s=shapeAt(v,shapes,i,x,y,z);
      const waterBlock=s?.water||s?.lava?s:overlay?.water?overlay:undefined;
      if(waterBlock){
        let surface:Surface|undefined;
        for(let f=0;f<6;f++){
          const adjacent=shapes[neighbor(v,i,x,y,z,cut,f)];
          if(waterBlock.lava?adjacent?.lava:wetNeighbor(i,x,y,z,f))continue;
          if(f!==2&&adjacent?.solid)continue;
          surface??=waterSurface(v,shapes,cut,x,y,z,waterBlock.lava);
          if(!surface)continue;
          if(!s?.waterSpace){
            quad(faces[f],x,y,z,waterBlock,waterBlock.parts[0],f,brightness[f],surface);
            continue;
          }
          for(const space of s.waterSpace){
            const {from,to}=space,axis=f>>1;
            if(f!==2&&(f%2?from[axis]!==0:to[axis]!==16))continue;
            const level=([u,,v]:number[])=>waterHeight(surface!,(u?to:from)[0]/16,(v?to:from)[2]/16);
            const heights=faces[2].map(level);
            const floor=from[1]/16,ceiling=to[1]/16;
            if(heights.every(h=>h<=floor)||f===2&&ceiling<1&&heights.every(h=>h>=ceiling))continue;
            const clipped=heights.map(h=>Math.min(ceiling,Math.max(floor,h))) as Surface;
            quad(faces[f],x,y,z,waterBlock,space,f,brightness[f],clipped);
          }
        }
      }
      // Invisible light blocks keep their pick volume and selection outline.
      if(!s||s.water||s.lava||s.block.name.startsWith('minecraft:light_block_'))continue;
      if(s.cross){
        for(const q of crossed)quad(q,x,y,z,s,s.parts[0],0,.92);
        continue;
      }
      // Most voxels in a deep LevelDB region have no visible face.
      if(s.solid&&x>0&&z>0&&y>0&&x+1<sx&&z+1<sz&&y<cut&&
         shapes[cells[i+sz]]?.solid&&shapes[cells[i-sz]]?.solid&&
         shapes[cells[i+1]]?.solid&&shapes[cells[i-1]]?.solid&&
         shapes[cells[i+stride]]?.solid&&shapes[cells[i-stride]]?.solid)continue;
      const parts=s.gate||s.chest||s.shulker?partsAt(v,shapes,i,x,y,z,cut):s.parts;
      for(const element of parts)for(let f=0;f<6;f++){
        const axis=f>>1;
        const border=f%2?element.from[axis]===0:element.to[axis]===16;
        if(border&&!element.rotation){
          const index=neighbor(v,i,x,y,z,cut,f),other=shapes[index];
          // A mixed cube can expose the neighbor through a different side.
          // Its opaque faces are front-sided, so their backs cannot hide it.
          const modes=s.material?.renderMethods;
          const sameFace=index===id&&(!modes||modes[s.faces[f]]!=='opaque'&&modes[s.faces[f]]===modes[s.faces[f^1]]);
          if(other&&(other.solid||sameFace&&!s.gate&&(s.parts.length===1||translucent.test(s.block.name))&&
              (f%2?element.to[axis]===16:element.from[axis]===0)))continue;
        }
        let light=brightness[f];
        if(border&&wetNeighbor(i,x,y,z,f)){
          const step=f%2?-1:1;
          const at=i+step*(axis===0?stride:axis===1?sz:1);
          light*=waterSkylight(v,shapes,at,axis===1?y+step:y,cut);
        }
        quad(faces[f],x,y,z,s,element,f,light);
      }
    }
  }
  // Greedy rectangles stay within each 16x16 chunk. The integer edges match
  // adjacent chunks even when one side is rebuilt or subdivided by an edit.
  for(const [key,ids] of planes){
    const layer=key&15,f=(key>>4)%6,axis=f>>1,y0=Math.floor(key/96)*16;
    for(let k=0;k<256;k++){
      const id=ids[k];
      if(!id)continue;
      const u=k&15,v=k>>4,s=shapes[id]!;
      let w=1,d=1;
      while(u+w<16&&ids[k+w]===id)w++;
      rows:while(v+d<16){
        for(let i=0;i<w;i++)if(ids[k+d*16+i]!==id)break rows;
        d++;
      }
      for(let row=k;row<k+16*d;row+=16)ids.fill(0,row,row+w);
      const x=x0+(axis===0?layer:u),y=y0+(axis===1?layer:v),z=z0+(axis===0?u:axis===1?v:layer);
      quad(faces[f],x,y,z,s,s.parts[0],f,brightness[f],undefined,w,d,true);
    }
  }
  if(!positions.length)return;
  const geo=new T.BufferGeometry();
  geo.userData.emitters=emitters;
  geo.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  geo.setAttribute('color',new T.Float32BufferAttribute(colors,3));
  geo.setAttribute('terrainTile',new T.Uint8BufferAttribute(tileInfo,4));
  geo.setAttribute('worldTint',new T.Uint8BufferAttribute(tint,1));
  const count=batches.reduce((n,b)=>n+b.length,0);
  const index=positions.length/3<65535?new Uint16Array(count):new Uint32Array(count);
  let offset=0;
  batches.forEach((indices,slot)=>{
    geo.addGroup(offset,indices.length,slot);
    index.set(indices,offset);
    offset+=indices.length;
  });
  geo.setIndex(new T.BufferAttribute(index,1));
  geo.computeVertexNormals();
  geo.computeBoundingBox();geo.computeBoundingSphere();
  return geo;
}
