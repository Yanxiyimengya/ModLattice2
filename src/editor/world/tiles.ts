import {wireTiles} from './redstone';
import {shallowReactive} from 'vue';
import {TerrainAtlas,tilesAcross} from './terrainAtlas';
import {air,type Atlas,type BlockTexture} from '../../../electron/platforms/bedrock/world/types';
export type Face='side'|'top'|'bottom';
export const faces:Face[]=['side','top','bottom'];
// Re-project only the cubes with no inventory image.
function inventory(top:HTMLCanvasElement,side:HTMLCanvasElement){
  const canvas=document.createElement('canvas');canvas.width=canvas.height=128;
  const g=canvas.getContext('2d')!;
  g.imageSmoothingEnabled=false;
  function face(image:HTMLCanvasElement,a:number,b:number,c:number,d:number,x:number,y:number,dark:number){
    g.setTransform(a,b,c,d,x,y);g.drawImage(image,0,0);
    g.globalCompositeOperation='source-atop';g.fillStyle='rgba(0,0,0,'+dark+')';g.fillRect(0,0,16,16);
    g.globalCompositeOperation='source-over';
  }
  face(side,3.4,1.7,0,4,9.6,32,.16);
  face(side,3.4,-1.7,0,4,64,59.2,.34);
  face(top,3.4,1.7,-3.4,1.7,64,4.8,0);
  return canvas.toDataURL();
}
export async function tile(name:string,face:Face,url?:string,overlay?:string){
  const c=document.createElement('canvas');
  c.width=c.height=16;
  const g=c.getContext('2d',{willReadFrequently:true})!;
  g.imageSmoothingEnabled=false;
  const img=new Image();
  if(url)img.src=url;
  if(url&&await img.decode().then(()=>true,()=>false)){
    g.drawImage(img,0,0,img.width,img.width,0,0,16,16);
    const grass=/^minecraft:(grass|grass_block)$/.test(name);
    if(grass&&face==='side'&&overlay){
      g.drawImage(await tile(name,'top',overlay),0,0);
      return c;
    }
    const tint=/water$/.test(name)?[57,125,220]:/leaves|vine$|:(?:short_grass|tall_grass|tallgrass|waterlily|reeds)$|fern/.test(name)?[110,172,68]:grass?[146,203,77]:null;
    if(tint&&name.startsWith('minecraft:')&&(!grass||face!=='bottom')){
      const px=g.getImageData(0,0,16,16),p=px.data;
      for(let i=0;i<p.length;i+=4){
        if(grass&&face==='side'&&i>=64*(2+Math.sin(Math.floor(i/4)%16)*1.3))continue;
        const light=(p[i]+p[i+1]+p[i+2])/620;
        for(let j=0;j<3;j++)p[i+j]=tint[j]*light;
        if(/water$/.test(name))p[i+3]=255;
      }
      g.putImageData(px,0,0);
    }
  }else{
    // The flat world must remain legible without a local Java texture library.
    const grass=/^minecraft:(grass|grass_block)$/.test(name);
    if(grass||/^minecraft:(dirt|bedrock|water|flowing_water)$/.test(name)){
      for(let y=0;y<16;y++)for(let x=0;x<16;x++){
        const n=(x*31+y*47+x*y*13)%23;
        const rgb=/water$/.test(name)?[40,98,182]:name.endsWith(':bedrock')?[75,75,75]:
          grass&&(face==='top'||face==='side'&&y<2+n%3)?[132,189,64]:[119,80,52];
        g.fillStyle='rgb('+rgb.map(c=>c+n*1.3).join(',')+')';
        g.fillRect(x,y,1,1);
      }
      return c;
    }
    // Neutral missing-material surface.
    g.fillStyle='#898b8c';g.fillRect(0,0,16,16);
    g.fillStyle='#808385';g.fillRect(0,0,8,8);g.fillRect(8,8,8,8);
  }
  return c;
}
export interface Material {
  renderMethods?:BlockTexture['renderMethods'];
  model?:BlockTexture['elements'];
  scene?:BlockTexture['scene'];
  variants:Map<string,number[]>;
  base:number[];
}

// Keep texel coordinates stable while a new material is decoded. Geometry
// already on the GPU doesn't move when the user changes the active block.
export async function bake(names:string[],atlas:Atlas){
  const page=new TerrainAtlas(),step=1/tilesAcross;
  // Lazy texture loads update the library and hotbar even if their Tiles prop is unchanged.
  const icons=shallowReactive<Record<string,string>>({}),colors:Record<string,string>={};
  const uv=new Map<string,Material>();
  const occupied=new Map<string,number[]>();
  function put(key:string,image:HTMLCanvasElement){
    const known=occupied.get(key);
    if(known)return known;
    const coords=page.put(occupied.size,image.getContext('2d')!.getImageData(0,0,16,16).data);
    occupied.set(key,coords);
    return coords;
  }
  const fallback=put('',await tile('','top'));
  async function append(name:string,entry?:BlockTexture){
    if(name===air||uv.has(name))return;
    const variants=new Map<string,number[]>();
    const images=await Promise.all(faces.map(face=>tile(name,face,entry?.[face],entry?.overlay)));
    const base=images.flatMap((image,i)=>{
      const key=entry?.[faces[i]];
      if(!key)return /^minecraft:(grass|grass_block|dirt|bedrock|water|flowing_water)$/.test(name)?
        put(name+'/'+faces[i],image):fallback;
      return put((/^minecraft:(grass|grass_block)$/.test(name)?faces[i]:'')+key,image);
    });
    if(entry?.images){
      const dust=name==='minecraft:redstone_wire'?new Map<string,HTMLCanvasElement>():undefined;
      for(const [id,url] of Object.entries(entry.images)){
        if(!url)continue;
        const face=faces.findIndex(f=>url===entry[f]);
        const sprite=face<0?await tile(name,'side',url):images[face];
        variants.set(id,face<0?put(url,sprite):base.slice(face*2,face*2+2));
        dust?.set(id,sprite);
      }
      if(dust?.size)wireTiles(entry.scene,dust,(key,canvas)=>variants.set(key,put(key,canvas)));
    }
    // Only synthesize an icon for the fallback path. BlockIcon prefers the
    // engine's cached 128 px image for stock blocks.
    icons[name]=entry?.icon||inventory(images[1],images[0]);
    const p=images[1].getContext('2d')!.getImageData(0,0,16,16).data;
    const rgb=[0,0,0];let n=0;
    for(let k=0;k<p.length;k+=4)if(p[k+3]){for(let a=0;a<3;a++)rgb[a]+=p[k+a];n++;}
    colors[name]='rgb('+rgb.map(v=>Math.round(v/Math.max(n,1))).join(',')+')';
    uv.set(name,{base,variants,model:entry?.elements,scene:entry?.scene,renderMethods:entry?.renderMethods});
  }
  const list=[...new Set(names)];
  for(let i=0;i<list.length;i+=24)
    await Promise.all(list.slice(i,i+24).map(name=>append(name,atlas[name])));
  return {texture:page.texture,opaque:page.opaque,icons,uv,colors,step,append,fallback,flush:()=>page.flush()};
}
export type Tiles=Awaited<ReturnType<typeof bake>>;
