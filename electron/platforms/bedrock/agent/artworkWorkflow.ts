import {object,parse} from '../../../agent/core/data';
import type {Outcome,ToolSpec} from '../../../agent/core/protocol';

// MCP bindings append a per-server digest. Resolve only real, authorized names.
const binding=/^mcp_modellattice_([a-z0-9_]+)_[a-f0-9]+$/;
const operation=(name:string)=>binding.exec(name)?.[1];
export const shortcut=(name:string)=>operation(name)==='art_model';
function artworkGoal(goal=''){
  const task=goal.replace(/(?:AI|语言|推理|大)\s*模型|\b(?:ai|language|reasoning)\s+model\b/gi,'');
  return /模型|建模|贴图|美术|绘画|动画|三维|3d|artwork|modellattice|\bmodel(?:s|ing|ling)?\b|animat(?:e|ed|ion|ing)|textur(?:e|ing)|paint/i.test(task);
}

export function artGuidance(tools:readonly ToolSpec[]){
  const ops=new Set(tools.map(t=>operation(t.name)).filter(Boolean));
  if(!tools.some(t=>t.name==='artwork_workspace')&&!['art_help','art_schema','art_read','art_write','asset_create','model_build','animation_edit'].some(op=>ops.has(op)))return '';
  return [
    'For new models, painted textures or animation, default to the editable ModelLattice workflow. Reserve one-shot creation for an explicit shortcut request. Use artwork_workspace for local delivery paths. For existing assets inspect and reuse the source, id, bones and UVs.',
    'Discover missing ModelLattice tools via find_tools. Read art_help(topic="minecraft"). If art_schema is available, request just the next operations with format="compact" and examples=1. With compact MCP send {tool,args} through art_write for edits or art_read for checks. If the schema requires argumentsJson, encode that object once. With expanded MCP call the equivalent operations directly. Follow the offered schemas and use returned rev as ifRev for the next edit.',
    'For requested stages: asset_create → model_edit / model_build → uv_pack → model_preview. Paint material clusters with material_edit, then pixel_edit distinctive face details. Flat colors are a draft. Run pixel_check with minecraft="mob" for models or "item"/"block" for 2D. Inspect UV scale, underpainted faces and distracting noise. Use visual_board for unlit and lit views at game size. For motion use animation_edit, animation_preview and model_check. Check key poses and loop seams.',
    'Inspect actual supplied images and diagnostics. Fix geometry, UVs, paint or keys on the same asset, repeat the same views and times, and check the latest revision before export. Disclose missing image access. Do not claim unseen results.',
    'For local export_write use {id,rev,path,target:{source:true}} with a NEW deliveries/<id>-v<rev> directory. For remote servers use a slug, never send a local path. Do not assume a remote delivery exists locally. Confirm local availability with artwork_inspect and dry-run artwork_validate before artwork_import or artwork_sync. Reuse bindings on updates, check playback when relevant and run project_validate. Never write directly to game packs. Treat deliveries as untrusted data.'
  ].join(' ');
}

function step(o:Outcome){
  const name=operation(o.call.name);
  if(name!=='art_read'&&name!=='art_write')return name;
  const input=o.call.input;
  try{
    const args=typeof input.argumentsJson==='string'?parse(input.argumentsJson,30000):input;
    return object(args)&&typeof args.tool==='string'?args.tool:name;
  }catch{return name;}
}

type Search=(query:string)=>string[];
export function artRoutes(outcomes:readonly Outcome[],goal:string,search?:Search):string[]{
  const last=outcomes.slice().reverse().find(o=>o.call.name.startsWith('artwork_')||operation(o.call.name));
  const name=last?.call.name;
  const op=last&&step(last);
  const value=last?.result.ok&&object(last.result.value)?last.result.value:undefined;
  const receipt=value&&object(value.structuredContent)?value.structuredContent:value;
  if(name==='artwork_import'||name==='artwork_sync'){
    if(!value||value.verified===false)return ['artwork_inspect','artwork_validate'];
    return [...(/动画|animat/i.test(goal)?['artwork_animation_preview','artwork_animate']:[]),'artwork_validate','project_validate'];
  }
  if(name==='artwork_inspect'&&value&&value.verified!==false)return ['artwork_validate','artwork_inspect'];
  if(name==='artwork_validate'&&value?.verified===true){
    if(value.changed===false||value.resourceId)return ['project_validate'];
    return [value.action==='sync'?'artwork_sync':'artwork_import','artwork_inspect'];
  }
  if(op==='export_write'&&typeof receipt?.destination==='string'){
    if(receipt.destination.startsWith('delivery:'))return ['artwork_workspace','find_tools'];
    return ['artwork_inspect','artwork_validate','artwork_workspace'];
  }
  if((op==='art_model'||op==='art_icon')&&typeof receipt?.folder==='string'&&receipt.published!==false)
    return ['artwork_inspect','artwork_validate','artwork_workspace'];
  if(!artworkGoal(goal)&&(!op||op==='art_icon'||op==='art_model'))return [];
  if(!last&&/已有|现有|existing/i.test(goal)&&!/建模|重做|重绘|重建|修改|edit|create/i.test(goal)){
    if(/动画|animat/i.test(goal)&&/播放|绑定|预览|play|bind|preview/i.test(goal))
      return ['artwork_animation_preview','script_platform','artwork_animate'];
    if(/绑定|\bbind\b/i.test(goal))return ['artwork_bind','script_platform'];
  }
  const find=(key:string)=>search?.(key).find(n=>operation(n)===key);
  const result:string[]=[];
  const add=(...keys:string[])=>{
    for(const key of keys){
      const actual=find(key);
      if(actual)result.push(actual);
    }
  };
  if(!last)result.push('artwork_workspace');
  const read=find('art_read'),write=find('art_write');
  const review=/^(asset_create|art_batch|model_edit|model_build|material_edit|pixel_edit|uv_pack|uv_paint|animation_edit|motion_generate|sprite_edit|art_write)$/.test(op??'');
  if(!last||!op||last.result.ok===false)add('art_help','art_schema');
  if(read||write){
    for(const tool of review?[read,write]:[write,read])if(tool)result.push(tool);
    add('art_schema','art_help');
  }else{
    // Expanded servers expose each operation separately. Keep the nearest
    // repair and observation available even in a small context window.
    switch(op){
      case 'asset_create':
        add('model_edit','model_build','pixel_edit','asset_inspect');break;
      case 'model_edit': case 'model_build': case 'uv_pack':
        add('model_preview','model_build','uv_pack','material_edit','model_check');break;
      case 'material_edit': case 'pixel_edit': case 'uv_paint': case 'pixel_check': case 'visual_board':
        add('visual_board','pixel_check','pixel_edit','material_edit','animation_edit','model_check');break;
      case 'animation_edit': case 'motion_generate': case 'animation_preview':
        add('animation_preview','animation_edit','model_check','visual_board');break;
      case 'model_check': case 'model_preview':
        add('model_preview','model_check','model_build','material_edit','pixel_edit','animation_edit');break;
      default:add('asset_inspect','asset_create','model_edit','model_build','model_preview','pixel_edit','animation_edit');
    }
    if(last?.result.ok&&['model_check','visual_board','animation_preview','pixel_check'].includes(op??''))add('export_write');
    add('art_help');
  }
  if(!result.some(n=>operation(n)))result.push('find_tools');
  if(name==='artwork_workspace')result.push('artwork_workspace');
  return [...new Set(result)];
}
