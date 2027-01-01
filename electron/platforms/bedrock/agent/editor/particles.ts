import {check,digest,object,record,type Dict} from '../../../../agent/node/data';
import {choice,int,shape,str,type Schema} from '../../../../agent/core/schema';
import type {Invocation,Tool} from '../../../../agent/core/protocol';
import {pngPreview,previewReceipt} from '../../../../agent/providers/image';
import {checkedText} from '../../../../agent/local/text';
import {textureFile} from '../../../../texture';
import {documentJson} from '../../bedrock';
import type {ParticleJob,ParticleRender,ParticleSample,ParticleTargets} from '../../particles/observation';
import {view,type Session} from './batch';
import {validateSource} from './validation';
import {feedbackFault,requireVerified} from './diagnostics';
import {editParticle,particleEdit} from './particleEdit';

const tags=['粒子','特效','调优','多视角','预览','particle','vfx','preview','tune','compare'];
const pathField=str(256,'Project particle UUID or virtual path. Create with content_create kind=particle first.');
const seconds:Schema={type:'number',minimum:0,maximum:6};
const extent:Schema={type:'number',minimum:.001,maximum:256,description:'Full axis span over the window, in blocks.'};
const common={
  path:pathField,hash:str(64,'Optional expected current source hash.'),
  seed:int(1,2147483646),duration:{...seconds,minimum:.05,description:'Seconds to scan. Default 5, maximum 6.'},
  view:choice('orthogonal','front','right','top','isometric'),background:choice('dark','light'),
};
const at={...seconds,description:'Comparison time in seconds. Defaults to a shared peak or the baseline peak for coverage tuning.'};
const inputs={
  particle_preview:shape({...common,particleEdit,times:{type:'array',items:seconds,minItems:1,maxItems:3,
    description:'Ascending times in the window. Defaults to onset, peak and decay.'}},['path']),
  particle_compare:shape({...common,at,particleEdit,candidatePath:pathField,savedBaseline:{type:'boolean',
    description:'Compare saved A to the open draft B.'}},['path']),
  particle_tune:shape({...common,at,iterations:int(1,6),target:shape({
    peakParticles:int(1,4096),width:extent,height:extent,depth:extent,
    coverage:{type:'number',minimum:.001,maximum:.9,description:'Mean visible fraction of the selected views at the chosen tick, each version fitted to its own full motion. Tunes billboard size.'},
  },[])},['path','target']),
};
const descriptions={
  particle_preview:'Observe the current particle draft or a proposed particleEdit. Fixed-seed, same-scale front/right/top PNG and per-frame metrics. Use one view to zoom. Check missing textures and warnings.',
  particle_compare:'Render A/B at one tick, seed and scale. Supply exactly one of candidatePath, particleEdit or savedBaseline:true. Compare against the current particle, then iterate with particle_tune or document_edit.',
  particle_tune:'Optimize emission, initial velocity and billboard size in memory for target peakParticles, width, height, depth or pixel coverage. Inspect A/B PNG, errors and seed checks. Apply tuning.particleEdit with path and hash via document_edit, then particle_preview to verify. No writes.',
};
type Operation=keyof typeof inputs;

export function particleTools(s:Session,render:ParticleRender):Tool[]{
  async function run(name:Operation,args:Dict,ctx:Invocation):Promise<Dict>{
    const {path,candidatePath}=args;
    check(typeof path==='string','bad_args');
    const ticks=Math.round(Number(args.duration??5)*60);
    const times=(Array.isArray(args.times)?args.times:args.at===undefined?undefined:[args.at])
      ?.map(time=>Math.round(Number(time)*60));
    if(times?.some((t,i)=>t>ticks||i>0&&t<=times[i-1]))
      feedbackFault('bad_args','Choose increasing times within duration, at least one 60 Hz tick apart.');
    if(name==='particle_compare'&&[!!candidatePath,!!args.particleEdit,args.savedBaseline===true].filter(Boolean).length!==1)
      feedbackFault('bad_args','Provide one candidatePath, particleEdit or savedBaseline:true.');
    if(name==='particle_tune')check(object(args.target)&&Object.keys(args.target).length,'bad_args');
    const v=await view(s,ctx);
    const {catalog,files}=v;
    const checks:(()=>Promise<void>)[]=[];
    const textures:Dict[]=[];
    const loaded=new Map<string,Awaited<ReturnType<typeof files.image>>>();
    async function read(p:string){
      check(catalog.objects.some(e=>e.path===p&&e.kind==='particle'),'wrong_resource');
      const src=await files.source(p,ctx);
      check(src.text.length<=524288,'too_large');
      checks.push(async()=>{
        const latest=await files.source(p,ctx);
        check(latest.text===src.text&&latest.revision===src.revision&&src.disk.hash===latest.disk.hash,'conflict');
      });
      return src;
    }
    const src=await read(path),hash=digest(src.text);
    check(args.hash===undefined||args.hash===hash,'conflict');
    async function sample(p:string,text:string):Promise<ParticleSample>{
      const document=documentJson(p,text);
      const effect=document.particle_effect;
      check(object(effect)&&object(effect.components)&&object(effect.description)&&object(effect.description.basic_render_parameters),'invalid_resource');
      const texture=effect.description.basic_render_parameters.texture;
      check(typeof texture==='string','invalid_resource');
      const key=textureFile((catalog.roots.rp??'')+texture,k=>catalog.objects.some(e=>e.path===k));
      if(!catalog.objects.some(e=>e.kind==='texture'&&e.path===key)){
        textures.push({status:'missing'});
        return {document};
      }
      const sprite=loaded.get(key)??await files.image(key,catalog);
      ctx.assertCurrent();
      if(!loaded.has(key)){
        loaded.set(key,sprite);
        if(sprite.hash)checks.push(async()=>check(await files.textureDigest(key,catalog)===sprite.hash,'conflict'));
      }
      textures.push({status:sprite.previewStatus,hash:sprite.hash,
        resized:sprite.width!==sprite.previewWidth||sprite.height!==sprite.previewHeight});
      return {document,...(sprite.image?{sprite:sprite.image}:{})};
    }
    const versions:ParticleSample[]=[];
    if(args.savedBaseline){
      check(src.dirty,'not_ready');
      versions.push(await sample(path,checkedText(src.disk.content)));
    }
    if(name!=='particle_preview'||!args.particleEdit)versions.push(await sample(path,src.text));
    let candidateHash:string|undefined;
    const validate=async(edit:string)=>{
      const next=editParticle(path,src.text,edit);
      requireVerified(await validateSource(v,path,next,false));
      candidateHash=digest(next);
      return next;
    };
    if(typeof candidatePath==='string'){
      const next=await read(candidatePath);
      candidateHash=digest(next.text);
      versions.push(await sample(candidatePath,next.text));
    }else if(typeof args.particleEdit==='string'){
      versions.push(await sample(path,await validate(args.particleEdit)));
    }
    const job:ParticleJob={versions,ticks,times,seed:Number(args.seed??42),background:args.background==='light'?'light':'dark',
      view:(args.view??'orthogonal') as ParticleJob['view']};
    if(name==='particle_tune'){
      if(object(args.target)&&args.target.coverage!==undefined&&textures[0].status!=='available')
        feedbackFault('not_ready','Pixel coverage tuning needs a decodable project sprite.');
      job.tune={iterations:Number(args.iterations??4),target:args.target as ParticleTargets};
    }
    ctx.assertCurrent();
    const result=await render(job,ctx.signal);
    ctx.assertCurrent();
    const report=record(result.report,32768);
    if(object(report.tuning)&&typeof report.tuning.particleEdit==='string')await validate(report.tuning.particleEdit);
    for(const verify of checks){await verify();ctx.assertCurrent();}
    const raw=Buffer.from(result.png.slice('data:image/png;base64,'.length),'base64');
    const receipt=previewReceipt(s.visual,pngPreview(raw),digest(raw),s.images);
    return {...report,path,hash,revision:src.revision,dirty:src.dirty,textures,
      ...(args.savedBaseline?{baselineHash:digest(checkedText(src.disk.content)),candidateHash:hash}:{}),
      ...(candidateHash?{candidateHash}:{}),...receipt};
  }
  return (Object.keys(inputs) as Operation[]).map(name=>({
    name,description:descriptions[name],tags,access:'read',version:'1',input:inputs[name],
    run:(args,ctx)=>run(name,args,ctx),
  }));
}
