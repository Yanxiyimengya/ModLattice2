import type {Plan} from './terrain';

// Self-contained so the Bedrock pack runs the exact sampler used by the editor.
// Keep arithmetic order in sync with Terrain.java, including negative coordinates.
export function createSampler(p:Plan,min:number){
  const layers:string[]=[];
  for(const l of p.layers)for(let i=0;i<l.depth;i++)layers.push(l.block);
  function hash(x:number,y:number,z:number,seed:number){
    let v=Math.imul(x,374761393)^Math.imul(y,1274126177)^Math.imul(z,668265263)^seed;
    v=Math.imul(v^(v>>>13),1274126177);
    return ((v^(v>>>16))>>>0)/4294967296;
  }
  const smooth=(t:number)=>t*t*(3-2*t);
  const mix=(a:number,b:number,t:number)=>a+(b-a)*t;
  function plane(x:number,z:number,y:number,seed:number){
    const a=Math.floor(x),b=Math.floor(z),u=smooth(x-a),v=smooth(z-b);
    return mix(mix(hash(a,y,b,seed),hash(a+1,y,b,seed),u),mix(hash(a,y,b+1,seed),hash(a+1,y,b+1,seed),u),v);
  }
  function volume(x:number,y:number,z:number,scale:number,salt:number){
    const a=Math.floor(y/scale),s=p.seed+salt;
    return mix(plane(x/scale,z/scale,a,s),plane(x/scale,z/scale,a+1,s),smooth(y/scale-a));
  }
  function height(x:number,z:number){
    if(p.mode==='flat')return p.base;
    const r=Math.sqrt(x*x+z*z);
    if(p.spawnRadius>0&&r<=p.spawnRadius)return p.base;
    let n=0,weight=1,total=0,scale=p.scale;
    for(let k=0;k<p.octaves;k++,weight*=0.5,scale*=0.5){
      n+=weight*plane(x/scale,z/scale,0,p.seed+k*31);
      total+=weight;
    }
    n/=total;
    const blend=p.spawnRadius>0&&r<p.spawnRadius+p.blend;
    if(p.mode==='islands'&&n<p.cutoff&&!blend)return min-1;
    const t=blend?smooth((r-p.spawnRadius)/p.blend):1;
    return p.base+Math.floor((2*n-1)*p.amplitude*t+0.5);
  }
  function region(x:number,z:number){
    if(!p.regions.length)return 0;
    const n=plane(Math.floor(x/4)*4/p.biomeScale,Math.floor(z/4)*4/p.biomeScale,0,p.seed+7201);
    let i=0;
    while(i<p.regions.length&&p.regions[i].threshold<=n)i++;
    return i;
  }
  function column(x:number,z:number,write:(from:number,to:number,block:string)=>void){
    const h=height(x,z),band=region(x,z);
    const bottom=Math.max(min,h-layers.length+1);
    if(h>=min){
      let current='',top=h;
      for(let y=h;y>=bottom;y--){
        const depth=h-y;
        let block=depth===0&&band?p.regions[band-1].surface:layers[depth];
        if(depth>1&&p.caves&&volume(x,y,z,p.caves.scale,901)>p.caves.threshold)block='';
        else for(let i=0;i<p.ores.length;i++){
          const o=p.ores[i];
          if(y>=o.minY&&y<=o.maxY&&block===o.replace&&volume(x,y,z,o.scale,301+i)>o.threshold){block=o.block;break;}
        }
        if(current!==block){if(current)write(y+1,top,current);top=y;current=block;}
      }
      if(current)write(bottom,top,current);
    }
    if(p.seaLevel!==undefined&&p.seaLevel>h)write(h+1,p.seaLevel,p.fluid);
    let filled=Math.max(h,p.seaLevel??min-1);
    for(let i=0;i<p.features.length;i++){
      const f=p.features[i],s=f.spacing,a=Math.floor(x/s),b=Math.floor(z/s);
      if(hash(a,0,b,p.seed+5001+i)>=f.chance)continue;
      const cx=a*s+Math.floor(s/2),cz=b*s+Math.floor(s/2);
      const origin=height(cx,cz);
      if(origin<min||origin<(p.seaLevel??min))continue;
      for(const part of f.parts){
        const dx=x-cx-part.x,dz=z-cz-part.z;
        if(dx<0||dx>=part.width||dz<0||dz>=part.length)continue;
        const start=Math.max(origin+part.y,filled+1),end=origin+part.y+part.height-1;
        if(start<=end){write(start,end,part.block);filled=end;}
      }
    }
  }
  return {height,region,column};
}
