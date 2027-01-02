import {object} from '../../../agent/core/data';
import type {Outcome} from '../../../agent/core/protocol';

// Use only the current request and host outcomes. Syntax is a minimum
// implementation check, never proof of runtime behavior.
export function completionGaps(goal:string,outcomes:readonly Outcome[]){
  const gaps:{tool:string;need:string}[]=[];
  if(!/制作|开发|实现|新增|添加|做一|创建|\b(build|create|implement)\b/i.test(goal)||
     /为什么|如何|只(?:要|做|需)?(?:分析|模型|美术)|不(?:用|要|需要)(?:写)?脚本|how (?:to|do)|explain|without scripts/i.test(goal))return gaps;
  const event=/(?:捕获|捕捉|抓捕|收服).{0,12}(?:生物|实体|怪物)|(?:扔出|投掷|右键|击中|命中|使用时).{0,18}(?:触发|造成|生成|捕捉|释放)|\b(?:capture|catch)\s+(?:a |the )?(?:mobs?|creatures?|entities)\b/i.test(goal);
  if(!event&&!/(脚本|\bscript\b)/i.test(goal))return gaps;
  let script=false,handler=false,model=false,icon=false,particle=false,validated=false;
  const animationCount=Math.max(1,new Set(goal.match(/(?:投掷|空中|飞行|捕捉|捕获|命中|待机|攻击|行走|死亡)(?=的?动画)/g)).size);
  const playback=new Map<string,number>();
  const items=new Set<string>();
  for(const {call,result} of outcomes){
    if(!result.ok||!object(result.value)){
      if(call.name==='project_validate')validated=false;
      continue;
    }
    const v=result.value;
    if(call.name==='project_validate'){
      validated=v.scope==='disk'&&v.verified===true&&!v.incomplete&&!v.dirty&&
        call.input.target===undefined&&call.input.targets===undefined&&call.input.packId===undefined;
      continue;
    }
    if(v.changed===true||v.saved===true||v.deleted===true)validated=false;
    if(v.verified!==true)continue;
    if(call.name==='item_create'&&typeof call.input.id==='string'&&v.saved===true)items.add(call.input.id);
    if(call.name==='script_create'&&v.saved===true||
       ['document_save','document_edit'].includes(call.name)&&v.saved===true&&/\.[jt]s$/i.test(String(v.path))){
      script=true;handler=false;
    }
    if(script&&(call.name==='script_create'||call.name==='script_check'&&v.surface==='disk')){
      const files=object(v.staticStructure)?v.staticStructure.files:undefined;
      handler=Array.isArray(files)&&files.some(f=>object(f)&&Array.isArray(f.subscriptions)&&f.subscriptions.length>0);
    }
    if(call.name==='content_create'&&v.saved===true&&call.input.kind==='particle')particle=true;
    if(['item_edit','item_create'].includes(call.name)&&v.saved===true&&call.input.icon)icon=true;
    if(['artwork_import','artwork_bind','artwork_sync','artwork_animate'].includes(call.name)&&v.bind&&object(v.links)){
      model ||= !!v.links.model;
      if(v.links.animation&&object(v.playback)&&object(v.playback.aliases)&&Array.isArray(v.playback.layers)&&v.playback.layers.length){
        const clips=Object.values(v.playback.aliases).filter(id=>typeof id==='string'&&id.startsWith('animation.'));
        playback.set(String(v.bind),new Set(clips).size);
      }
      icon ||= !!v.links.texture&&(v.bindKind==='item'||items.has(String(v.bind)));
    }
  }
  if(!script)gaps.push({tool:'script_create',need:'Save the requested gameplay logic. Assets alone do not implement it.'});
  else if(event&&!handler)gaps.push({tool:'script_check',need:'Verify a saved event subscription for the interaction.'});
  if(event){
    if(!model&&/建模|模型|3d|model/i.test(goal))gaps.push({tool:'artwork_import',need:'Bind the model to the entity.'});
    if(/动画|animat/i.test(goal)&&![...playback.values()].some(n=>n>=animationCount))
      gaps.push({tool:'artwork_animate',need:'Verify playback for '+animationCount+' requested clip(s). Use a controller for separate phases.'});
    if(!icon&&/图标|icon/i.test(goal))gaps.push({tool:'item_edit',need:'Bind the requested item icon.'});
    if(!particle&&/粒子|particle/i.test(goal))gaps.push({tool:'content_create',need:'Create the requested particle effect.'});
  }
  if(event&&!validated)gaps.push({tool:'project_validate',need:'Run {} on disk after the final edit.'});
  return gaps;
}
