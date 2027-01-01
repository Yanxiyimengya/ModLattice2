import {OrthographicCamera,Scene,Vector3,WebGLRenderer} from 'three';
import type {ParticleJob,ParticleResult,ParticleSample} from '../../../../electron/platforms/bedrock/particles/observation';
import {billboards} from '../billboards';
import {ParticleSimulation} from '../sim';
import {object} from '../sim/molang';
import {Bounds,representative,round,scan,type Scan} from './scan';
import {tune} from './tune';

const views={
  front:{label:'FRONT   +Z',axis:[0,0,1]},
  right:{label:'RIGHT   +X',axis:[1,0,0]},
  top:{label:'TOP   +Y',axis:[0,1,0]},
  isometric:{label:'ISO',axis:[1,.8,1]},
};
const scene=new Scene(),layer=billboards(scene);
const renderer=new WebGLRenderer({antialias:true,preserveDrawingBuffer:true});

async function appearance(sample:ParticleSample){
  const effect=object(sample.document.particle_effect);
  const board=object(object(effect.components)['minecraft:particle_appearance_billboard']);
  const render=object(object(effect.description).basic_render_parameters);
  let image:HTMLImageElement|undefined;
  if(sample.sprite){
    // A detached WebContentsView has no compositor frame to flush decode().
    // The local data URL load event is sufficient for Three's texture upload.
    const sprite=new Image();
    await new Promise<void>((resolve,reject)=>{
      sprite.onload=()=>resolve();
      sprite.onerror=()=>reject(Error('sprite'));
      sprite.src=sample.sprite!;
    });
    image=sprite;
  }
  return {image,material:String(render.material),facing:String(board.facing_camera_mode||'rotate_xyz')};
}

function stats(pixels:Uint8ClampedArray,size:number,bg:number){
  let ink=0,bright=0,edge=0;
  const r=bg>>16,g=(bg>>8)&255,b=bg&255;
  for(let i=0;i<pixels.length;i+=4){
    if(Math.abs(pixels[i]-r)+Math.abs(pixels[i+1]-g)+Math.abs(pixels[i+2]-b)<8)continue;
    ink++;
    if(Math.min(pixels[i],pixels[i+1],pixels[i+2])>=248)bright++;
    const x=i/4%size,y=Math.floor(i/4/size);
    if(Math.min(x,y,size-x-1,size-y-1)<2)edge++;
  }
  return {coverage:round(ink/(size*size)),whiteFraction:round(bright/Math.max(1,ink)),edgePixels:edge};
}

function fit(job:ParticleJob,scans:Scan[]){
  const bounds=new Bounds();
  for(let i=0;i<3;i++)bounds.include(i,0,0);
  for(const s of scans)bounds.merge(s.bounds);
  const center=new Vector3().fromArray(bounds.low.map((l,i)=>(l+bounds.high[i])/2));
  const axes=job.view==='orthogonal'?[views.front,views.right,views.top]:[views[job.view]];
  const span=job.view==='isometric'?Math.hypot(...bounds.size):Math.max(...bounds.size);
  const half=Math.max(.005,span*.56);
  const cameras=axes.map(view=>{
    const camera=new OrthographicCamera(-half,half,half,-half,.0001,half*10+1);
    camera.position.fromArray(view.axis).normalize().multiplyScalar(half*4).add(center);
    if(view===views.top)camera.up.set(0,0,-1);
    camera.lookAt(center);
    camera.updateMatrixWorld(true);
    return camera;
  });
  return {axes,cameras,half,center};
}

async function render(job:ParticleJob):Promise<ParticleResult>{
  const versions=job.versions.slice();
  const scans=versions.map(v=>scan(v,job.seed,job.ticks));
  const light=job.background==='light',bg=light?0xd9e2eb:0x111e30;
  renderer.setClearColor(bg);
  const original=await appearance(versions[0]);
  // Use the baseline peak for every optimization step, including seed checks.
  const probeTick=job.times?.[0]??(job.tune?.target.coverage?representative([scans[0],scans[0]])[0]:0);
  const probe=(sample:ParticleSample,s:Scan,seed:number)=>{
    const size=224,canvas=document.createElement('canvas');
    canvas.width=canvas.height=size;
    const ctx=canvas.getContext('2d',{willReadFrequently:true})!;
    const {cameras}=fit(job,[s]);
    const sim=new ParticleSimulation(sample.document,seed);
    sim.seek(probeTick/60);
    if(renderer.domElement.width!==size)renderer.setSize(size,size);
    let coverage=0,limited=false;
    for(const camera of cameras){
      if(layer.update({...original,particles:sim.particles},camera))limited=true;
      renderer.render(scene,camera);
      ctx.drawImage(renderer.domElement,0,0);
      coverage+=stats(ctx.getImageData(0,0,size,size).data,size,bg).coverage;
    }
    return {coverage:round(coverage/cameras.length),limited};
  };
  const tuning=job.tune?tune(job,scans[0],job.tune.target.coverage?probe:undefined):undefined;
  if(tuning){
    versions.push(tuning.candidate);
    scans.push(tuning.best);
  }
  const times=job.times??(job.tune?.target.coverage?[probeTick]:representative(scans));
  const {axes,cameras,center,half}=fit(job,scans);
  const rows=times.length*versions.length,cols=cameras.length;
  const size=Math.min(Math.floor(692/cols),Math.floor(724/rows))-6;
  const sheet=document.createElement('canvas');
  sheet.width=76+(size+6)*cols;
  sheet.height=42+(size+6)*rows;
  const ctx=sheet.getContext('2d',{willReadFrequently:true})!;
  renderer.setSize(size,size);
  ctx.fillStyle=light?'#f8fafc':'#081321';
  ctx.fillRect(0,0,sheet.width,sheet.height);
  function label(s:string,x:number,y:number,font=14,accent=false){
    ctx.font='600 '+font+'px sans-serif';
    ctx.fillStyle=light?(accent?'#087966':'#34465a'):(accent?'#7ae3da':'#c9dbef');
    ctx.textAlign='center';
    ctx.fillText(s,x,y);
  }
  const left=(i:number)=>76+i*(size+6);
  axes.forEach((view,i)=>label(view.label,left(i)+size/2,27));
  const frames=[];
  const reference:Uint8ClampedArray[]=[];
  const changedPixels:number[]=[];
  for(const [index,sample] of versions.entries()){
    const sim=new ParticleSimulation(sample.document,job.seed);
    const style=(index===0||tuning)?original:await appearance(sample);
    for(const tick of times){
      if(!sim.seek(tick/60))throw Error('tick');
      const top:number=42+frames.length*(size+6);
      const time=round(sim.time),version='AB'[index];
      label(versions.length>1?version:String(frames.length+1).padStart(2,'0'),38,top+size/2-5,20,true);
      label(time.toFixed(3)+' s',38,top+size/2+18,13);
      const box=new Bounds();
      for(const p of sim.particles)if(p.a>0&&p.width&&p.height)box.add(p);
      const cells=cameras.map((camera,i)=>{
        // Recompute billboard axes and transparent sort order for every camera.
        const limited=layer.update({...style,particles:sim.particles},camera);
        renderer.render(scene,camera);
        if(renderer.getContext().isContextLost())throw Error('context lost');
        ctx.drawImage(renderer.domElement,left(i),top);
        const pixels=ctx.getImageData(left(i),top,size,size).data;
        if(versions.length===2){
          if(!index)reference.push(pixels);
          else{
            const before=reference[i];
            let changes=0;
            for(let k=0;k<pixels.length;k+=4){
              if(before[k]!==pixels[k]||before[k+1]!==pixels[k+1]||before[k+2]!==pixels[k+2])changes++;
            }
            changedPixels.push(changes);
          }
        }
        return {limited,...stats(pixels,size,bg)};
      });
      frames.push({version,time,tick,live:sim.particles.length,extent:box.size.map(round),cells});
    }
  }
  const report={seed:job.seed,duration:round(job.ticks/60),views:axes.map(v=>v.label),background:job.background,
    center:center.toArray().map(round),unitsPerTile:round(half*2),versions:scans.map(s=>s.summary),frames,
    ...(changedPixels.length?{changedPixels,tilePixels:size*size}:{}),
    ...(tuning?{tuning:tuning.result}:{})};
  return {png:sheet.toDataURL('image/png'),report:JSON.stringify(report)};
}
Object.assign(window,{renderParticles:render});
