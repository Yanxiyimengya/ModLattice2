import {ParticleSimulation,type Particle} from '../sim';
import type {ParticleSample} from '../../../../electron/platforms/bedrock/particles/observation';

export const round=(n:number)=>Math.round(n*10000)/10000;
export class Bounds {
  low=[Infinity,Infinity,Infinity];
  high=[-Infinity,-Infinity,-Infinity];
  include(axis:number,lo:number,hi:number) {
    if(lo<this.low[axis])this.low[axis]=lo;
    if(hi>this.high[axis])this.high[axis]=hi;
  }
  merge(other:Bounds){
    for(let i=0;i<3;i++)this.include(i,other.low[i],other.high[i]);
  }
  add(p:Particle){
    // A circumscribed sphere covers every camera-facing mode and spin angle.
    const r=Math.hypot(p.width,p.height);
    this.include(0,p.x-r,p.x+r);
    this.include(1,p.y-r,p.y+r);
    this.include(2,p.z-r,p.z+r);
  }
  get size(){return this.high.map((h,i)=>Math.max(0,h-this.low[i]));}
}

export function scan(version:ParticleSample,seed:number,ticks:number){
  const sim=new ParticleSimulation(version.document,seed);
  const bounds=new Bounds(),weights:number[]=[];
  let peakParticles=0;
  for(let t=0;t<=ticks;t++){
    if(t)sim.step();
    let weight=0;
    for(const p of sim.particles){
      if(p.a<=0||!p.width||!p.height)continue;
      bounds.add(p);
      weight+=Math.abs(p.width*p.height)*p.a;
    }
    weights.push(weight);
    peakParticles=Math.max(peakParticles,sim.particles.length);
    if(sim.done)break;
  }
  const [width,height,depth]=bounds.size.map(round);
  const metrics={width,height,depth,peakParticles};
  const summary={...metrics,spawned:sim.spawned,dropped:sim.dropped,
    warnings:Array.from(sim.warnings).slice(0,12).map(w=>w.slice(0,100)),empty:!weights.some(Boolean),finished:sim.done};
  return {bounds,metrics,weights,summary};
}
export type Scan=ReturnType<typeof scan>;

// Select real occupied ticks, retaining short bursts and avoiding empty sleep phases.
// For comparisons choose one common peak, even when one version has no particles.
export function representative(scans:Scan[]){
  let weights=Array.from({length:Math.max(...scans.map(s=>s.weights.length))},
    (_,i)=>Math.max(...scans.map(s=>s.weights[i]??0)));
  if(scans.length===2){
    const overlap=weights.map((_,i)=>(scans[0].weights[i]??0)*(scans[1].weights[i]??0));
    if(overlap.some(Boolean))weights=overlap;
  }
  const visible=weights.map((_,i)=>i).filter(i=>weights[i]>0);
  if(!visible.length)return [0];
  const max=Math.max(...weights);
  const peaks=visible.filter(i=>weights[i]===max);
  const peak=peaks[Math.floor(peaks.length/2)];
  if(scans.length>1)return [peak];
  if(visible.length<=3)return visible;
  const at=visible.indexOf(peak),last=visible.length-1;
  const a=at===0?0:Math.floor(at*.35);
  const b=Math.max(a+1,at===last?Math.floor(last/2):at===0?Math.ceil(last/2):at);
  const c=at===last?last:Math.min(last,Math.max(b+1,Math.round(b+(last-b)*.72)));
  return [visible[a],visible[b],visible[c]];
}
