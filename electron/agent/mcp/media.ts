import {bytes,check,clean,codeOf,diagnosticText,digest,object,safeResult,ToolReplyError,type Dict,type Json} from '../node/data';
import {inlinePreview,pngPreview,rememberFrame,type VisualContext,type RasterPreview} from '../providers/image';
import type {Invocation} from '../core/protocol';

export interface MediaFile {
  name:string;
  mimeType:string;
  base64:string;
  preview?:string;
}
export interface MediaTarget {
  visual?:VisualContext;
  sendImages:boolean;
  decode?(source:string):Promise<string|undefined>;
  save?(ctx:Invocation,files:MediaFile[]):void;
  relay?(content:Dict[],structured?:Dict):void;
}
interface Part {file:MediaFile;info:Dict}
const types:Record<string,string>={'image/png':'png','image/jpeg':'jpg','image/webp':'webp','image/gif':'gif',
  'audio/wav':'wav','audio/mpeg':'mp3','audio/ogg':'ogg','application/json':'json','text/plain':'txt',
  'application/zip':'zip','model/gltf-binary':'glb','model/gltf+json':'gltf','application/pdf':'pdf'};
const limit=16;
const maxSummary=18000;
// The protocol reader allows larger arrays than the task journal. Detect
// them explicitly, without catching unrelated output validation failures.
function longArray(value:Json):boolean{
  if(Array.isArray(value))return value.length>4096||value.some(longArray);
  return object(value)&&Object.values(value).some(longArray);
}
function fits(value:Dict,cap:number){
  if(longArray(value))return false;
  try{safeResult(value,cap);return true;}
  catch(err){if(codeOf(err)==='too_large')return false;throw err;}
}

function fileName(name:unknown,mime:string,i:number){
  const leaf=typeof name==='string'?clean(name.split(/[?#]/)[0]!.split(/[\\/]/).at(-1)??'').replace(/[^\p{L}\p{N}_-]+/gu,'_').slice(0,64):'';
  const ext=Object.hasOwn(types,mime)?types[mime]:'bin';
  return ((leaf||'mcp-'+(i+1)).replace(new RegExp('_'+ext+'$','i'),'')||'mcp')+'.'+ext;
}
function binary(s:string){
  if(!s||s.length%4||!/^[A-Za-z0-9+/]+={0,2}$/.test(s))return;
  const raw=Buffer.from(s,'base64');
  return raw.toString('base64')===s?raw:undefined;
}
async function preview(file:MediaFile,target:MediaTarget|undefined):Promise<RasterPreview>{
  if(file.mimeType==='image/png')return pngPreview(Buffer.from(file.base64,'base64'));
  if(target?.decode&&/^image\/(jpeg|webp|gif)$/.test(file.mimeType)){
    const source='data:'+file.mimeType+';base64,'+file.base64;
    try{return inlinePreview(await target.decode(source));}catch{return {previewStatus:'invalid_image'};}
  }
  return {previewStatus:'invalid_image'};
}

// A large multi-tool response still needs a usable index, even if only
// individual follow-up requests can return the full, nested schemas.
function schemaSummary(structured:Dict):Dict|undefined{
  const entries=Array.isArray(structured.tools)?structured.tools:[structured];
  const tools:Dict[]=[];
  let remaining=7400;
  for(const row of entries){
    if(!object(row)||!object(row.inputSchema)||typeof row.name!=='string')continue;
    const schema=row.inputSchema,properties:Dict={};
    const summary:Dict={name:row.name.slice(0,128),...(typeof row.via==='string'?{via:row.via.slice(0,128)}:{}),
      ...(typeof row.description==='string'?{description:row.description.slice(0,100)}:{}),
      required:Array.isArray(schema.required)?schema.required.filter(k=>typeof k==='string').slice(0,24):[],properties};
    if(object(schema.properties))for(const [key,v] of Object.entries(schema.properties).slice(0,36)){
      properties[key]=object(v)&&typeof v.type==='string'?v.type.slice(0,32):'see schema';
    }
    const size=bytes(JSON.stringify(summary))+1;
    if(size>remaining||tools.length>=24)break;
    remaining-=size;tools.push(summary);
  }
  if(tools.length)return {truncated:true,tools,total:entries.length};
}

export function checkMcpReply(value:Dict,guard?:(text:string)=>void){
  if(value.isError!==true)return;
  const lines=Array.isArray(value.content)?value.content.filter(object)
    .filter(b=>b.type==='text'&&typeof b.text==='string').map(b=>String(b.text)):[];
  const structured=object(value.structuredContent)?value.structuredContent:undefined;
  const error=structured?.error;
  const fallback=object(error)?error.message:error??structured?.message;
  const text=lines.join('\n').trim() || (typeof fallback==='string'?fallback:'MCP request failed');
  throw new ToolReplyError(diagnosticText(text,guard)??'MCP error details withheld');
}

// A service result has two representations. Only small, validated observations
// go through the task journal, context packer and live result events. Originals
// stay in the project archive or go directly to the requesting MCP connection.
export async function projectResult(method:string,value:Dict,ctx:Invocation,target:MediaTarget|undefined,guard:(v:Json)=>void,documentation=false):Promise<Json>{
  checkMcpReply(value,guard);
  guard(value);
  if(!['tools/call','resources/read','prompts/get'].includes(method))return safeResult(value);
  const structured=method==='tools/call'?value.structuredContent:undefined;
  check(structured===undefined||object(structured),'protocol');
  const source=method==='tools/call'?value.content??(structured?[]:undefined):
    method==='resources/read'?value.contents:value.messages;
  check(Array.isArray(source)&&source.length<=512,'protocol');
  const parts:Part[]=[],blocks:Json[]=[],relay:Dict[]=[];
  let pixels=0;
  function add(base64:string,mimeType:string,name?:unknown){
    check(parts.length<limit,'too_large');
    const file:MediaFile={name:fileName(name,mimeType,parts.length),mimeType,base64};
    const info:Dict={slot:parts.length,name:file.name,mimeType,bytes:Buffer.byteLength(base64,'base64')};
    parts.push({file,info});
    return info.slot;
  }
  for(const item of source){
    check(object(item),'protocol');
    const block=method==='prompts/get'?item.content:item;
    check(object(block),'protocol');
    const resource=block.type==='resource'?block.resource:method==='resources/read'?block:undefined;
    check(resource===undefined||object(resource),'protocol');
    const data=resource??block;
    const type=resource?'resource':String(block.type??'unknown');
    const uri=typeof data.uri==='string'?data.uri:undefined;
    const mime=typeof data.mimeType==='string'?data.mimeType.toLowerCase().split(';')[0]!.trim():'';
    const b:Dict={type,...(uri?{uri}:{}),...(mime?{mimeType:mime}:{}),
      ...(method==='prompts/get'?{role:String(item.role??'user')}:{})};
    const encoded=resource?data.blob:block.data;
    if(typeof data.text==='string'){
      b.text=clean(data.text);
      if(resource)b.slot=add(Buffer.from(data.text).toString('base64'),mime||'text/plain',uri);
      relay.push(resource?{type:'resource',resource:data}:{type:'text',text:b.text});
    }else if(typeof encoded==='string'){
      const raw=binary(encoded);
      if(!raw)b.previewStatus='invalid_image';
      else{
        // A binary resource is not exempt from the configured-secret checks.
        guard(raw.toString('utf8'));
        const slot=add(encoded,mime||'application/octet-stream',uri??data.name) as number;
        b.slot=slot;
        const {file,info}=parts[slot]!;
        if(type==='image'||mime.startsWith('image/')){
          const p=++pixels<=8?await preview(file,target):{previewStatus:'decode_limit' as const,image:undefined};
          const {image,...metadata}=p;
          Object.assign(info,metadata);
          if(image)file.preview=image;
          ctx.assertCurrent();
        }
        if(resource)relay.push({type:'resource',resource:data});
        else if(type==='image'||type==='audio')relay.push({type,data:encoded,mimeType:mime});
      }
    }else if(type==='resource_link'&&uri){
      b.name=String(data.name??'');
      relay.push({type,uri,name:b.name,...(mime?{mimeType:mime}:{})});
    }else b.omitted=true;
    blocks.push(type==='text'&&method==='tools/call'&&typeof b.text==='string'?b.text:b);
  }
  const field=method==='tools/call'?'content':method==='resources/read'?'contents':'messages';
  // Some services return the entire schema twice, as JSON and serialized
  // text. Preserve distinct prose and the untouched relay representation.
  if(documentation&&structured){
    const encoded=JSON.stringify(structured);
    for(let i=blocks.length-1;i>=0;i--)if(blocks[i]===encoded)blocks.splice(i,1);
  }
  const result:Dict={...(documentation?{mcpDocumentation:true}:{}),...(structured?{structuredContent:structured}:{}),[field]:blocks};
  // Preserve the complete non-binary payload as an explicit downloadable file
  // when it cannot fit the normal tool-result budget.
  const json=JSON.stringify(result);
  if(bytes(json)>maxSummary||!fits(result,maxSummary)){
    const serial=Buffer.from(json);
    const slot=add(serial.toString('base64'),'application/json','result');
    result.fullResult={slot,bytes:serial.length,sha256:digest(serial),truncated:true};
    if(structured&&!fits({structuredContent:structured},8000))
      result.structuredContent=schemaSummary(structured)??{truncated:true,excerpt:JSON.stringify(structured).slice(0,1600)};
    result[field]=blocks.slice(0,24).map(b=>object(b)?{type:String(b.type).slice(0,32),...(typeof b.text==='string'?{text:b.text.slice(0,120)}:{}),
      ...(typeof b.slot==='number'?{slot:b.slot}:{})}:String(b).slice(0,120));
  }
  if(parts.length)result.mcpMedia=parts.map(p=>p.info);
  guard(result);
  ctx.assertCurrent();
  const visual=target?.visual;
  const staged=visual&&target.sendImages&&!visual.disabled?structuredClone(visual):undefined;
  for(const {file,info} of parts){
    if(file.preview){
      info.imageRef='sha256:'+digest(Buffer.from(file.base64,'base64'));
      if(staged){
        const imageIndex=rememberFrame(staged,file.preview,undefined,ctx.operation);
        if(imageIndex!==undefined)info.imageIndex=imageIndex;
      }else if(visual)info.previewStatus='model_unsupported';
    }
  }
  const safe=safeResult(result);
  if(parts.length)target?.save?.(ctx,parts.map(p=>p.file));
  if(staged&&visual)Object.assign(visual,staged);
  if(relay.length)target?.relay?.(relay,structured);
  return safe;
}
