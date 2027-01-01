import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { object, resourceJson } from '../../../electron/platforms/bedrock/bedrock';
import { advance, compileClip, nativeRate, sampleClip, type Clip } from '../../../electron/platforms/bedrock/animation';
import { diagnostic } from '../../../electron/i18n';
import { motions } from '../../../electron/platforms/bedrock/controllers/binding';
import { motionPicker } from '../animation/resources';
import { label, type EntityEditor } from './editor';

// A manually selected RP clip. BP scripts, queries and AI are never ticked.
export function useEntityPlayback(e:EntityEditor) {
  const aliases=computed(()=>{
    const resources=motionPicker(motions(e.objects,'rp'));
    return Object.entries(e.desc.animations??{}).flatMap(([key,value])=>{
      const row=typeof value==='string' && value.startsWith('animation.') && resources.exact(value);
      return row?[{...row,value:key,label:key}]:[];
    });
  });
  const options=computed(()=>[{value:'',label:label('stop')},...aliases.value]);
  const choice=ref('');
  const row=computed(()=>aliases.value.find(r=>r.value===choice.value));
  const clip=shallowRef<Clip>();
  const time=ref(0),playing=ref(false);
  let frame=0,previous=0;
  function pause(){cancelAnimationFrame(frame);playing.value=false;}
  function tick(now:number){
    const c=clip.value;
    if(!c||document.hidden||!playing.value)return pause();
    const next=advance(time.value,Math.min(.1,(now-previous)/1000)*(nativeRate(c.raw)??1),c.duration||1,c.loop);
    time.value=next.time;
    previous=now;
    if(next.finished)return pause();
    frame=requestAnimationFrame(tick);
  }
  function toggle(){
    if(playing.value)return pause();
    if(!clip.value){choice.value=aliases.value[0]?.value??'';return;}
    if(time.value>=clip.value.duration)time.value=0;
    previous=performance.now();playing.value=true;
    frame=requestAnimationFrame(tick);
  }
  watch([()=>row.value?.id,()=>row.value?.path,()=>row.value&&e.docText(row.value.path),
    ()=>row.value&&e.objects.find(o=>o.path===row.value!.path)?.hash],async ([id,path,text],_,cleanup)=>{
    pause();clip.value=undefined;time.value=0;
    if(!id||!path){choice.value='';return;}
    let stale=false;cleanup(()=>{stale=true;});
    try{
      const doc=resourceJson(text??(await window.desktop.readDocument(e.session,path)).content);
      if(!stale&&object(doc.animations?.[id])){clip.value=compileClip(doc.animations[id],doc.format_version);toggle();}
    }catch(error){if(!stale)e.notify(diagnostic(error));}
  });
  onBeforeUnmount(pause);
  const pose=computed(()=>clip.value?sampleClip(clip.value,time.value,{}).pose:{});
  return {choice,options,time,pose,playing,toggle};
}
