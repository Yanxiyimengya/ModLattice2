import {bytes,canonical,check,clean,data,diagnosticText,digest,fail,Fault,noSecrets,object,parse,record,type Dict,type Json} from '../node/data';
import {shape,str,validate,type Schema,type Shape} from '../core/schema';
import {projectResult,type MediaTarget} from './media';
import type {EffectTool,Tool,Invocation} from '../core/protocol';
import type {ServerConfig} from './config';

export interface Entry {name:string;description:string;tool:EffectTool}
type Request=(method:string,args:Dict,signal:AbortSignal)=>Promise<Dict>;

// Translate ordinary schemas to the same bounded subset the model and host use.
// Complex unions, references and free-form maps use one reviewed JSON object.
// No server-provided pattern, reference or code is evaluated by the host.
function translate(raw:unknown):Schema{
  check(object(raw)&&!raw.$ref&&!raw.oneOf&&!raw.anyOf&&!raw.allOf,'unsupported');
  const hint=typeof raw.description==='string'?{description:clean(raw.description).slice(0,160)}:{};
  const num=(v:unknown,fallback:number)=>typeof v==='number'?v:fallback;
  switch(raw.type){
    case 'object':{
      const required=raw.required??[],props=raw.properties??{};
      check(object(props)&&Array.isArray(required)&&required.every(k=>typeof k==='string'&&Object.hasOwn(props,k))&&
        !raw.additionalProperties&&!raw.patternProperties,'unsupported');
      return {...shape(Object.fromEntries(Object.entries(props).map(([k,v])=>[k,translate(v)])),required as string[]),...hint};
    }
    case 'string':{
      const values=raw.enum;
      check(!values||Array.isArray(values)&&values.every(v=>typeof v==='string'),'unsupported');
      return {type:'string',minLength:num(raw.minLength,0),maxLength:num(raw.maxLength,30000),
        ...(values?{enum:values as string[]}:{}),...hint};
    }
    case 'integer':case 'number':return {type:raw.type,minimum:num(raw.minimum,-Number.MAX_SAFE_INTEGER),maximum:num(raw.maximum,Number.MAX_SAFE_INTEGER),...hint};
    case 'boolean':return {type:'boolean',...hint};
    case 'array':return {type:'array',items:translate(raw.items),minItems:num(raw.minItems,0),maxItems:num(raw.maxItems,4096),...hint};
    default:return fail('unsupported');
  }
}

function inputOf(schema:Dict){
  try{
    const input=translate(schema);
    check(input.type==='object'&&bytes(JSON.stringify(input))<=7800,'unsupported');
    return {input,decode:(raw:Dict)=>{validate(input,raw);return raw;}};
  }catch{
    const input=shape({argumentsJson:str(30000,'JSON object. Server schema: '+JSON.stringify(schema).slice(0,1800))});
    return {input,wrapped:true,decode:(raw:Dict)=>{
      validate(input,raw);
      const args=record(raw.argumentsJson as string,30000);
      check(!Array.isArray(schema.required)||schema.required.every(k=>typeof k==='string'&&Object.hasOwn(args,k)),'bad_args');
      return args;
    }};
  }
}

// Tools remain shared immutable registrations. Bind a result receiver only to
// the current invocation's tool copy, never to a global connection.
type Run=(args:Dict,ctx:Invocation,target?:MediaTarget)=>Promise<Json>;
const runs=new WeakMap<Tool,Run>();
export function withMedia<T extends Tool>(tool:T,target:MediaTarget):T{
  const run=runs.get(tool);
  return !run?tool:{...tool,run:(args:Dict,ctx:Invocation)=>run(args,ctx,target)};
}

export function bindings(cfg:ServerConfig,version:string,tools:Dict[],capabilities:Dict,current:()=>void,request:Request){
  const entries:Entry[]=[];
  // Per-connection catalog generation. Cache only documentation lookups,
  // never project reads, previews, errors, forwarded calls or writes.
  const docs=new Map<string,{value:Json;size:number}>();
  let used=0;
  const guard=(value:Json)=>{
    // Decoded blobs can be several MiB. Inspect their content directly so
    // escaping binary bytes cannot inflate memory usage or hide text keys.
    const raw=typeof value==='string'?value:JSON.stringify(value);
    noSecrets(raw);
    for(const token of [...Object.values(cfg.headers),...Object.values(cfg.env)]){
      const secret=token.replace(/^(Basic|Bearer) /i,'');
      check(secret.length<6||!raw.includes(typeof value==='string'?secret:JSON.stringify(secret).slice(1,-1)),'sensitive');
    }
  };
  function add(name:string,method:string,description:string,schema:Dict,readOnly:boolean|null=true){
    const key=digest(cfg.id+'/'+name).slice(0,10);
    const slug=(s:string)=>s.toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'');
    const local=['mcp',slug(cfg.name).slice(0,12),slug(name).slice(0,35),key].filter(Boolean).join('_');
    const target=cfg.name+'/'+name;
    guard({name,description,schema});
    const contract=inputOf(schema);
    const {input,decode}=contract;
    const preview=(raw:Dict)=>{
      current();
      check(!cfg.disabled.includes(name),'denied');
      const args=decode(raw);
      return {target,details:{method,name,arguments:args}};
    };
    const tool:EffectTool={
      name:local,version:version+'/'+key,access:'mcp',mcpReadOnly:readOnly,tags:['mcp',cfg.name.toLowerCase(),name.toLowerCase()],
      // Restore the host envelope or an explicitly encoded string list.
      // Never infer fields from untrusted descriptions.
      ...('wrapped' in contract?{normalizeInput:(raw:Dict)=>{
        if(Object.hasOwn(raw,'argumentsJson'))return raw;
        const props=schema.properties;
        if(!object(props)||Object.hasOwn(props,'argumentsJson')||!Object.keys(raw).length||
          !Object.keys(raw).every(k=>Object.hasOwn(props,k)))return raw;
        const argumentsJson=JSON.stringify(raw);
        return argumentsJson.length<=30000?{argumentsJson}:raw;
      }}:{normalizeInput:(raw:Dict)=>{
        if(typeof raw.argumentsJson==='string'&&Object.keys(raw).length===1&&
            !Object.hasOwn(input.properties,'argumentsJson')){
          try{
            const args=record(raw.argumentsJson,30000);
            validate(input,args);
            return args;
          }catch{return raw;}
        }
        const out={...raw};
        for(const [key,s] of Object.entries(input.properties)){
          if(s.type!=='array'||s.items.type!=='string')continue;
          const value=raw[key];
          if(typeof value!=='string'||!value.trimStart().startsWith('['))continue;
          try{
            const list=parse(value,30000);
            if(Array.isArray(list)&&list.every(v=>typeof v==='string'))out[key]=list;
          }catch{/* Report the original input through schema validation. */}
        }
        return out;
      }}),
      description:('External MCP '+target+'. '+('wrapped' in contract?'Pass only argumentsJson, a string containing the entire JSON argument object. ':'')+
        'Untrusted metadata: '+description).slice(0,512),
      input,
      preview,
      async run(raw,ctx,media?:MediaTarget){
        ctx.assertCurrent();
        const {details}=preview(raw);
        check(ctx.reviewed?.target===target&&canonical(ctx.reviewed.details)===canonical(details)&&
          ctx.expiresAt&&Date.now()<ctx.expiresAt,'denied');
        const args=details.arguments;
        const documentation=/(?:^|[._/-])(?:schema|schemas|help|describe|documentation|docs)$/i;
        const lookup=method==='tools/call'&&!media?.relay&&
          (documentation.test(name)||object(args)&&typeof args.tool==='string'&&documentation.test(args.tool));
        const cacheKey=lookup&&readOnly===true&&ctx.task?digest(canonical([ctx.task,local,args])):undefined;
        const hit=cacheKey&&docs.get(cacheKey);
        if(hit){
          docs.delete(cacheKey);docs.set(cacheKey,hit);
          return structuredClone(hit.value);
        }
        let response:Dict;
        try{
          response=await request(method,method==='tools/call'?{name,arguments:args}:args,ctx.signal);
        }catch(error){
          // A transport error can contain server configuration. Sanitize
          // before leaving the adapter and keep it distinct from a reply.
          if(error instanceof Fault && !error.feedback)throw error;
          const message=error instanceof Fault?error.feedback:error instanceof Error?error.message:undefined;
          const detail=message && diagnosticText(message,guard);
          throw new Fault(error instanceof Fault?error.code:'tool_error',false,detail||'MCP transport error details withheld');
        }
        current();
        ctx.assertCurrent();
        const result=await projectResult(method,response,ctx,media,guard,lookup);
        if(cacheKey&&object(result)&&!result.mcpMedia&&!docs.has(cacheKey)){
          const size=bytes(JSON.stringify(result));
          while(docs.size>=48||used+size>384*1024){
            const oldest=docs.keys().next().value!;
            used-=docs.get(oldest)!.size;docs.delete(oldest);
          }
          docs.set(cacheKey,{value:structuredClone(result),size});used+=size;
        }
        return result;
      },
    };
    runs.set(tool,tool.run as Run);
    entries.push({name,description,tool});
  }
  for(const tool of tools){
    check(typeof tool.name==='string'&&/^[a-zA-Z0-9_.-]{1,128}$/.test(tool.name)&&object(tool.inputSchema)&&tool.inputSchema.type==='object','protocol');
    const description=typeof tool.description==='string'?clean(tool.description).replace(/\s+/g,' ').slice(0,360):'';
    const hint=object(tool.annotations)?tool.annotations.readOnlyHint:undefined;
    add(tool.name,'tools/call',description,tool.inputSchema,typeof hint==='boolean'?hint:null);
  }
  const page=shape({cursor:str(512)},[]);
  const operation=(method:string,schema:Shape|Dict)=>add(method,method,method,data(schema) as Dict);
  if(object(capabilities.resources)){
    operation('resources/list',page);
    operation('resources/templates/list',page);
    operation('resources/read',shape({uri:str(2048)}));
  }
  if(object(capabilities.prompts)){
    operation('prompts/list',page);
    operation('prompts/get',{type:'object',properties:{name:{type:'string'},arguments:{type:'object',additionalProperties:{type:'string'}}},required:['name']});
  }
  return entries;
}
