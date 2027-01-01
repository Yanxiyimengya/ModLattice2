import * as T from 'three';

// Mesh UVs address a fixed virtual grid. Only allocate the rows in use.
// A 16px sprite has exactly five mip levels, including its own 1px average.
export const tileSize=16,tilesAcross=128;
const width=tilesAcross*tileSize;
const linear=Float32Array.from({length:256},(_,i)=>{
  const s=i/255;
  return s<=.04045?s/12.92:((s+.055)/1.055)**2.4;
});
const srgb=Uint8Array.from({length:4097},(_,i)=>{
  const v=i/4096;
  return Math.round(255*(v<=.0031308?12.92*v:1.055*v**(1/2.4)-.055));
});

function page(rows:number){
  const levels=[];
  for(let size=tileSize;size;size>>=1){
    const w=size*tilesAcross,h=size*rows;
    levels.push({width:w,height:h,data:new Uint8Array(w*h*4)});
  }
  return {levels,rows};
}

export class TerrainAtlas {
  private storage=page(2);
  private dirty=false;
  readonly opaque=new Uint8Array(tilesAcross*tilesAcross);
  readonly texture=new T.DataTexture();
  constructor(){
    this.texture.generateMipmaps=false;
    this.texture.colorSpace=T.SRGBColorSpace;
    this.texture.magFilter=T.NearestFilter;
    this.texture.minFilter=T.NearestMipmapLinearFilter;
    this.bindPage();
  }
  private bindPage(){
    this.texture.image=this.storage.levels[0];
    this.texture.mipmaps=this.storage.levels;
    // Three's stock depth/shadow pass samples the same physical texels.
    this.texture.repeat.y=tilesAcross/this.storage.rows;
    this.texture.needsUpdate=true;
  }

  put(index:number,rgba:Uint8ClampedArray){
    const x=index%tilesAcross,y=Math.floor(index/tilesAcross);
    if(y>=tilesAcross)throw Error('limit');
    if(y>=this.storage.rows){
      const larger=page(2**Math.ceil(Math.log2(y+1)));
      this.storage.levels.forEach((m,i)=>larger.levels[i].data.set(m.data));
      // Free the immutable GPU allocation but keep every material reference.
      this.texture.dispose();
      this.storage=larger;
      this.bindPage();
    }
    const {levels}=this.storage;
    const data=levels[0].data;
    // Canvas rows are top-down. GPU coordinates start at the bottom left.
    const start=(y*width+x)*tileSize*4;
    let opaque=true;
    for(let row=0;row<tileSize;row++){
      const from=(tileSize-row-1)*tileSize*4;
      data.set(rgba.subarray(from,from+tileSize*4),start+row*width*4);
      for(let k=from+3;k<from+tileSize*4;k+=4)if(rgba[k]!==255)opaque=false;
    }
    this.opaque[index]=Number(opaque);
    // Filter within one sprite, in linear light. Transparent pixels must
    // not darken the visible leaf/plant edges as the block recedes.
    for(let level=1;level<levels.length;level++){
      const src=levels[level-1],dst=levels[level],size=tileSize>>level;
      const a=src.data,b=dst.data,stride=src.width*4;
      for(let j=y*size;j<(y+1)*size;j++)for(let i=x*size;i<(x+1)*size;i++){
        const p=(j*src.width+i)*8,q=(j*dst.width+i)*4;
        const w0=a[p+3],w1=a[p+7],w2=a[p+stride+3],w3=a[p+stride+7];
        const weight=w0+w1+w2+w3;
        b[q+3]=Math.round(weight/4);
        if(!weight)continue;
        for(let c=0;c<3;c++){
          const k=p+c;
          const sum=linear[a[k]]*w0+linear[a[k+4]]*w1+linear[a[k+stride]]*w2+linear[a[k+stride+4]]*w3;
          b[q+c]=srgb[Math.round(sum*4096/weight)];
        }
      }
    }
    this.dirty=true;
    return [x/tilesAcross,y/tilesAcross];
  }
  flush(){
    if(this.dirty)this.texture.needsUpdate=true;
    this.dirty=false;
  }
}
