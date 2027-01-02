import { levels } from '../../agent/providers/effort';
import { engines } from '../../agent/speech/runtime-pins';
import {
  baseline, bool, dict, eitherText, file, hash, integer, list, matches, MiB, nullable, num, one,
  optional, record, requireValue, session, shape, source, tagged, text, tuple, word, type Rule,
} from '../../application/ipc/guard';

const label = text();
const count = integer();
const position = shape({line:count,character:count});
const range = shape({start:position,end:position});
export const language = tagged('type',{
  start:{},refresh:{},cancel:{id:count},
  open:{path:word,version:count,language:word,text:source},
  change:{path:word,version:count,changes:list(shape({range:optional(range),text:source}),131072)},
  close:{path:word},
  query:{id:count,path:word,version:count,
    method:one('completion','resolve','hover','definition','references','signatureHelp',
      'prepareRename','rename','codeAction','formatting','declaration'),
    position:optional(position),range:optional(range),newName:optional(label),includeDeclaration:optional(bool),
    item:optional(record),tabSize:optional(integer(1,1024)),insertSpaces:optional(bool)},
});

export const target = matches(/^[a-zA-Z0-9._-]+:[^\x00-\x1f]{1,1024}$/);
const inputs = list(shape({path:file,hash}));
const task = {target,inputs,context:optional(shape({profile:text(255,1),revision:count,generation:count}))};
const run = {run:session};
export const runtime = tagged('type',{
  inspect:{},current:{},cancel:run,stop:run,stopLogs:run,exit:run,
  build:task,run:task,deploy:task,latest:{target},select:{target},
  configure:{target,version:word,settings:dict(eitherText(label,list(word,16)),128)},
});
const link = optional(shape({path:file,hash:optional(hash),line:optional(count),column:optional(count),
  evidence:one('file','component','identifier','frame')}));
const message:Rule = (v,f)=>eitherText(source,shape({
  key:word,params:optional(dict((input,field)=>{
    if (typeof input === 'number') num(input,field);
    else if (Array.isArray(input)) list(message,1024)(input,field);
    else message(input,field);
  },128)),
}))(v,f);
const logLine = tagged('origin',{
  game:{raw:source,message:source,severity:optional(label),file:optional(label)},
  runtime:{message},
},{time:label,source:label,level:one('verbose','info','warning','error'),link});
export const log = shape({...run,target,started:integer(0,8_640_000_000_000_000),lines:list(logLine,131072,1)});

const effort = one(...levels);
const efforts = optional(list(effort,levels.length));
const thinking = eitherText(one('enable_thinking','adaptive'),shape({min:count,max:count,output:optional(count)}));
const model = shape({
  model:word,name:optional(label),vision:optional(bool),efforts,effortOverride:efforts,thinking:optional(thinking),
  detectedVision:optional(bool),detectedTools:optional(bool),toolsOverride:optional(bool),defaultEffort:optional(effort),
  contextTokens:optional(count),inputTokens:optional(count),outputTokens:optional(count),detectedContext:optional(count),detectedInput:optional(count),detectedOutput:optional(count),
});
const provider = shape({
  vendor:one('openai','anthropic','deepseek','compatible'),id:optional(label),endpoint:label,
  key:optional(label),keyFile:optional(bool),clearKey:optional(bool),
});
const permission = optional(one('readOnly','onDemand','autoReview','full'));
const image = optional(text(96 * MiB));
const engine = one(...engines);
const speech = tagged('action',{
  enable:{enabled:bool},select:{engine},install:{engine},uninstall:{engine},cancel:{engine},
},{type:one('speech')});
const meta = {
  handle:word,path:word,disk:label,revision:count,dirty:bool,active:bool,locked:bool,
  saving:optional(bool),external:optional(bool),readOnly:optional(bool),
  diagnostics:optional(shape({ errors:count,warnings:count,other:count,lines:list(count,131072),
    issues:optional(list(shape({line:count,severity:count,message:source}),131072)) })),
};
const doc = shape({
  ...meta,text:source,semantic:optional(record),
  selection:optional(shape({start:count,end:count,firstLine:count,lastLine:count})),
  inspector:optional(shape({kind:label,label,identifier:label,icon:label})),
});
const docs = shape({
  documents:list(shape(meta)),busy:optional(bool),inspected:optional(shape({path:word,hash})),
  pending:optional(shape({settings:bool,translations:bool,inspector:bool})),
});
const reply = {session,id:word};
const url = {session,url:text(8192,1)};
const general = tagged('type',{
  integration:{action:one('status','install','remove','config','command'),client:optional(word),headless:optional(bool)},info:{},selectModel:{id:word},configure:{provider,models:list(model,512)},discover:{provider},remove:{id:word},
  setProviderEnabled:{id:word,enabled:bool},refreshCatalog:{},probeModel:{id:word,effort},
  referenceFolder:{session,action:one('choose','remove')},stopJob:{...reply,thread:word},
  documents:{...reply,list:docs},document:{...reply,document:optional(doc)},uiPreview:{...reply,image},
  threads:{session},openLink:url,loadImage:url,
  artwork:{session,action:one('list','open','inspect','apply','follow','unfollow'),asset:optional(text(64,1)),folder:optional(text(128,1)),virtualFolder:optional(text(256,1)),target:optional(text(256,1)),review:optional(word)},
  mcpMedia:{session,thread:word,operation:word,slot:integer(0,15),action:one('preview','view','save')},
  history:{session,thread:optional(label),before:optional(count),after:optional(count)},
  exportHistory:{session,scope:one('all','thread'),thread:optional(word)},
  forget:{session,thread:word},
  start:{session,thread:word,goal:source,mode:one('ask','react','plan'),permission,continueFrom:optional(word),
    effort:optional(effort),profile:label,
    attachments:list(shape({name:word,image,text:optional(source),nativeData:optional(text(384*MiB))}),128),
    reference:optional(shape({path:word,revision:optional(count),image}))},
  resume:{...reply,permission,proposalReply:optional(shape({operation:word,choice:one('approve','deny')}))},
  stop:{session,thread:word,cancel:bool},
  review:{session,decision:shape({id:word,fingerprint:word,choice:one('approve','deny','later'),remember:optional(bool)})},
  peer:{session,action:one('offer','disconnect','connect','close')},
  mic:{session,take:word,action:one('arm','begin','finish','cancel')},
  pcm:{session,take:word,samples:requireValue(v=>v instanceof Float32Array && v.length<=1_048_576 && v.every(Number.isFinite))},
});
const secrets=optional(dict(nullable(text(8192)),64));
const server={id:word};
const mcp=tagged('action',{
  list:{},edit:server,remove:server,connect:server,disconnect:server,refresh:server,
  toggle:{...server,tool:text(128,1),enabled:bool},
  import:{json:text(262144,1)},
  save:{id:optional(word),draft:shape({name:text(48,1),transport:one('stdio','http','sse'),
    command:optional(text(2048)),args:optional(list(text(4096),128)),cwd:optional(text(2048)),
    url:optional(text(4096)),env:secrets,headers:secrets})},
},{type:one('mcp')});
export const agent:Rule = (v,f)=>{
  const kind=typeof v==='object'&&v&&'type' in v?v.type:undefined;
  (kind==='speech'?speech:kind==='mcp'?mcp:general)(v,f);
};

const atlas = {names:list(text(255),512)};
export const preview = tagged('type',{
  archive:{},folder:{},atlas,sky:{},vanillaFog:{identifier:word},
});
const coord = integer(-32_000_000,32_000_000);
const vector = list(coord,3,3);
const block = shape({
  name:word,version:integer(-2_147_483_648,4_294_967_295),states:dict(eitherText(label,num),65536),
  types:optional(dict(num,65536)),opaque:optional(bool),payload:optional(source),
});
const storage = shape({
  stacks:list(shape({slot:count,name:word,count,damage:num,preserve:optional(bool)}),65536),loot:optional(label),
});
const edits = list(tuple(coord,coord,coord,coord,block,optional(nullable(block)),optional(nullable(storage)),
  optional(shape({record:optional(record),partner:optional(vector)}))),131072);
const cells = requireValue(v=>v instanceof Uint16Array && v.byteLength<=256*MiB);
const volume = shape({
  origin:vector,size:vector,palette:list(block,65536),cells,secondary:optional(cells),
  locked:requireValue(v=>v instanceof Uint8Array && v.byteLength<=256*MiB),
  storage:optional(dict(storage,131072)),blockEntities:optional(list(record,131072)),readOnly:optional(bool),
});
export const scene = tagged('type',{
  project:{},archive:{},folder:{},atlas,hotbar:{},textures:{},import:{},release:{},
  region:{region:shape({dim:coord,x:coord,z:coord,radius:count})},
  copy:{id:hash,edits},structure:{volume},draft:{id:hash,hash:optional(baseline),edits:optional(edits)},
});
