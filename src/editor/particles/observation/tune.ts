import type {ParticleJob,ParticleSample,ParticleTargets} from '../../../../electron/platforms/bedrock/particles/observation';
import {clamp,object} from '../sim/molang';
import {round,scan,type Scan} from './scan';

const speed='minecraft:particle_initial_speed';
const steady='minecraft:emitter_rate_steady',instant='minecraft:emitter_rate_instant';
const billboard='minecraft:particle_appearance_billboard';
const axes=['width','height','depth'] as const;
type Trial=Scan&{metrics:Scan['metrics']&{coverage?:number};limited?:boolean};
type Probe=(version:ParticleSample,scan:Scan,seed:number)=>{coverage:number;limited:boolean};

function scale(value:unknown,factor:number){
  if(factor===1)return value;
  if(typeof value==='number')return round(value*factor);
  if(typeof value==='string'&&value.length<=256&&!/[;{}]|\breturn\b/i.test(value))
    return '('+value+') * '+round(factor);
  return value;
}
function proposal(source:ParticleSample,goal:ParticleTargets,initial:Scan){
  const effect=object(source.document.particle_effect),components=object(effect.components);
  const rate=steady in components?steady:instant;
  const field=rate===steady?'spawn_rate':'num_particles';
  const emitter=object(components[rate]);
  const original=components[speed];
  const direction=object(components['minecraft:emitter_shape_point']).direction;
  let vector=Array.isArray(original)?original:undefined;
  if(!vector&&typeof original==='number'&&Array.isArray(direction)&&direction.length===3&&direction.every(Number.isFinite)){
    const length=Math.hypot(...direction)||1;
    vector=direction.map(x=>round(x*original/length));
  }
  // Always derive from the original values, never compound Molang strings.
  const factors=[1,1,1];
  let density=1,sizeScale=1;
  const board=object(components[billboard]);
  return (current:Trial,damping:number)=>{
    const edits:Record<string,unknown>={};
    if(goal.coverage&&current.metrics.coverage!==undefined&&Array.isArray(board.size)&&board.size.length===2){
      // Pixel area changes roughly with the square of the side length.
      const factor=Math.sqrt(goal.coverage/Math.max(.0001,current.metrics.coverage));
      sizeScale=clamp(sizeScale*Math.pow(clamp(factor,.25,4),damping),.01,100);
      edits[billboard]={...board,size:board.size.map((n:unknown)=>scale(n,sizeScale))};
    }
    if(goal.peakParticles&&typeof emitter[field]==='number'){
      density=clamp(density*Math.pow(goal.peakParticles/Math.max(1,current.metrics.peakParticles),damping),.001,4096);
      const n=clamp((emitter[field]||1)*density,1,4096);
      const newRate={...emitter,[field]:rate===steady?round(n):Math.round(n)};
      if(rate===steady&&typeof emitter.max_particles==='number')
        newRate.max_particles=Math.max(goal.peakParticles,emitter.max_particles);
      edits[rate]=newRate;
    }
    if(axes.some(k=>goal[k])&&!object(components['minecraft:particle_motion_parametric']).relative_position){
      const ratios:number[]=[];
      axes.forEach((key,i)=>{
        if(!goal[key])return;
        const ratio=clamp(goal[key]!/Math.max(.0001,current.metrics[key]),.125,8);
        ratios.push(ratio);
        factors[i]=clamp(factors[i]*Math.pow(ratio,damping),.001,1000);
      });
      if(vector){
        edits[speed]=vector.map((value,i)=>{
          const key=axes[i];
          if(!goal[key])return value;
          if(value===0&&goal[key]!>initial.metrics[key]){
            // Open a collapsed axis symmetrically, leaving other axes unchanged.
            return '(variable.particle_random_'+(i+1)+' - 0.5) * '+round(factors[i]);
          }
          return scale(value,factors[i]);
        });
      }else if(original!==undefined){
        // A radial scalar emitter cannot be stretched on just one axis.
        const active=axes.map((k,i)=>goal[k]?factors[i]:1);
        edits[speed]=scale(original,Math.pow(active[0]*active[1]*active[2],1/ratios.length));
      }
    }
    const document={...source.document,particle_effect:{...effect,components:{...components,...edits}}};
    return {sample:{...source,document},edits};
  };
}

export function tune(job:ParticleJob,baseline:Scan,probe?:Probe){
  const {target,iterations}=job.tune!;
  const keys=Object.keys(target) as (keyof ParticleTargets)[];
  const score=(s:Trial)=>round(keys.reduce((sum,key)=>sum+Math.abs(s.metrics[key]!/target[key]!-1),0)/keys.length);
  function evaluate(sample:ParticleSample,seed:number,s=scan(sample,seed,job.ticks)):Trial{
    if(!probe)return s;
    const {coverage,limited}=probe(sample,s,seed);
    return {...s,metrics:{...s.metrics,coverage},limited};
  }
  const source=job.versions[0],next=proposal(source,target,baseline);
  let best=evaluate(source,job.seed,baseline),candidate=source,edit='',current=best;
  const attempts=[{...best.metrics,error:score(best)}];
  const seen=new Set<string>();
  for(let i=0;i<iterations&&score(best)>.025;i++){
    const {sample,edits}=next(current,i===0?1:.7);
    const patch=JSON.stringify({components:edits});
    if(!Object.keys(edits).length||seen.has(patch)||patch.length>8192)break;
    seen.add(patch);
    current=evaluate(sample,job.seed);
    attempts.push({...current.metrics,error:score(current)});
    if(!current.limited&&!current.summary.empty&&current.summary.dropped<=baseline.summary.dropped&&
       current.summary.warnings.every(w=>baseline.summary.warnings.includes(w))&&score(current)<score(best)){
      best=current; candidate=sample; edit=patch;
    }
  }
  const checks=edit?[17,93].map(offset=>{
    const seed=(job.seed+offset)%2147483647||1;
    const before=evaluate(source,seed),after=evaluate(candidate,seed);
    return {seed,before:score(before),after:score(after),
      valid:!after.limited&&!after.summary.empty&&after.summary.dropped<=before.summary.dropped&&
        after.summary.warnings.every(w=>before.summary.warnings.includes(w))};
  }):[];
  const improved=!!edit&&checks.every(c=>c.valid&&c.after<=c.before+.025);
  return {candidate,best,result:{target,attempts,checks,improved,bestError:score(best),
    status:improved?'improved':edit?'unstable':'no_improvement',...(improved?{particleEdit:edit}:{})}};
}
