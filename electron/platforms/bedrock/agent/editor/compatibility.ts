import {sharedRenderMethods,blockToolFields,componentKeys,supportsComponent,type ComponentFamily} from '../../componentContract';
import type {Scope} from '../../../../application/itemTargets';
import {needsLocalEvent} from '../../discovery/templates';
import {properties,jsonDefinition} from '../../discovery/properties';
import {entityMode} from '../../discovery/entityForms';
import {pickerRules,blockedReason} from '../../discovery/catalog';
import {spawnBasics,spawnFields} from '../../discovery/actions';
import {inventory,short} from '../../discovery/native';
import {itemCatalog} from '../../items/catalog';
import {overrideDecision,stockItems,stockPath,stockFields} from '../../items/overrides';
import {capability,featureNames} from '../../compatibility/bedrock';
import {brewingPotions,potionDecision} from '../../recipes/presets';
import {availableModules,moduleDecision} from '../../compatibility/modules';
import {modules} from '../../compatibility/snapshots.json';
import {keyVersions,sampleKeys,type SampleCatalog} from '../../compatibility/catalogKeys';
import {biomeTags,biomeTypes,tagSummary} from '../../compatibility/biomeFilters';
import {stackObservation,type StackRole} from '../../compatibility/stackEvidence';
import {vanillaStates} from '../../compatibility/blockStates';
import {stackDecision,vanillaDecision,vanillaNames,type VanillaRegistry} from '../../compatibility/vanilla';
import {context,release,type Decision} from '../../compatibility/target';
import {display} from '../../../../i18n';
import {zh} from '../../../../i18n/agent';
import {bytes,check,object,type Dict,type Json} from '../../../../agent/core/data';
import type {ReadTool} from '../../../../agent/core/protocol';
import {choice,shape,str} from '../../../../agent/core/schema';
import type {DraftPort} from './port';

const moduleNames=[...new Set(modules.map(m=>m.name))];
const server='@minecraft/server', ui='@minecraft/server-ui';
function restrictSchema(schema:Json,keys:readonly string[]){
  if(!object(schema))return;
  if(Array.isArray(schema.anyOf))for(const branch of schema.anyOf)restrictSchema(branch,keys);
  if(!object(schema.properties))return;
  schema.properties=Object.fromEntries(Object.entries(schema.properties).filter(([k])=>keys.includes(k)));
  if(Array.isArray(schema.required))schema.required=schema.required.filter(k=>keys.includes(String(k)));
  schema.additionalProperties=false;
}

export function nearest(name:string,names:Iterable<string>,limit=3) {
  const short=(s:string)=>s.toLowerCase().replace(/^(minecraft:|@minecraft\/|query\.|math\.)/,'');
  const a=short(name);
  if (!a || a.length>80) return [];
  function distance(value:string) {
    const b=short(value);
    if (a===b) return 0;
    if (b.startsWith(a)) return 1;
    if (b.includes(a)) return 2;
    if (Math.abs(a.length-b.length)>5) return 99;
    let last=Array.from({length:b.length+1},(_,i)=>i);
    for (let i=0;i<a.length;i++) {
      const next=[i+1];
      for (let j=0;j<b.length;j++) next.push(Math.min(next[j]+1,last[j+1]+1,last[j]+Number(a[i]!==b[j])));
      last=next;
    }
    return last[b.length]!;
  }
  return [...names].map(n=>({n,d:distance(n)})).filter(x=>x.d<=Math.min(5,Math.max(2,a.length/2)))
    .sort((x,y)=>x.d-y.d || x.n.length-y.n.length || x.n.localeCompare(y.n)).slice(0,limit).map(x=>x.n);
}

export function compatibilityTool(port:DraftPort,activeFormat?:string):ReadTool {
  // One host catalog per task. Never cache document contents or authorization.
  const cache=new Map<string,Dict>();
  const tables=new Map<string,ReturnType<typeof itemCatalog>>();
  return {
    name:'compatibility_check',access:'read',version:'2',tags:zh['agent.tags.compatibility'].split(' '),
    description:'Use name or names by kind. Stack requires role and data suffix. itemOverride takes vanilla ID or *. biomeType for is_biome, biome for IDs. biomeTag declared=members, observed=usage. One block returns states. Modules @minecraft/server or @minecraft/server-ui. detail=schema for one component or spawnCondition. Set scope to the resource scope. javaFields lists projected fields. Only use named Agent actions to edit.',
    input:shape({kind:choice('feature','vanilla','module','itemComponent','entityComponent','blockComponent','particleComponent','biomeComponent','spawnCondition','itemOverride','stack'),name:str(128),role:choice('recipe','loot','trade'),
      registry:choice('item','block','biome','entity','camera','biomeTag','biomeType','sound','blockSound','blockEvent','terrain','namedSound','musicDefinitions','locale','texturePath','potion'),
      names:{type:'array',items:str(128),minItems:1,maxItems:12},format:str(24,'Actual file format. Defaults to linked item or target for itemComponent.'),
      scope:choice('common','bedrock','java'),apiVersion:str(32),detail:choice('summary','schema','versions')},['kind']),
    run(input,ctx):Dict {
      ctx.assertCurrent();
      const {kind,detail='summary'}=input;
      const registry=(input.registry as VanillaRegistry|'biomeTag'|'biomeType'|'potion'|SampleCatalog|undefined)??'item';
      check(!input.registry || kind==='vanilla','bad_args');
      check((kind==='stack')===(input.role!==undefined),'bad_args');
      const batch=Array.isArray(input.names);
      check(batch!==(typeof input.name==='string') && (!input.apiVersion || kind==='module') &&
        (detail==='summary' || detail==='schema' && ['itemComponent','entityComponent','blockComponent','particleComponent','biomeComponent','spawnCondition'].includes(String(kind)) && !batch || detail==='versions' && kind==='module'),'bad_args');
      const inputs=batch ? input.names as string[] : [String(input.name)];
      const names=[...new Set(inputs.map(n=>['entityComponent','blockComponent','itemComponent','particleComponent','biomeComponent','spawnCondition'].includes(String(kind)) && !n.includes(':')?'minecraft:'+n:n))];
      const scope=(input.scope??'bedrock') as Scope;
      check(!input.scope||String(kind).endsWith('Component'),'bad_args');
      const target=port.profile ?? port.target;
      const format=input.format as string|undefined ?? (kind==='itemComponent' ? activeFormat ?? port.target : ['entityComponent','blockComponent','particleComponent','biomeComponent','spawnCondition'].includes(String(kind))?port.target:undefined);
      const profile=context(target,format);
      const base={target:profile.version,platform:profile.platform!,...(format?{format}:{})};
      const from=(d:Decision):Dict=>({status:d.status,allowed:d.allowed,
        ...(d.reason?{reason:display(d.reason).slice(0,220)}:{}),...(detail!=='summary' && d.source ? {source:d.source}:{})});
      const current=release(profile.version);
      let hits=0;
      function lookup(name:string):Dict {
        const key=JSON.stringify([profile,kind,name,batch,input.role,input.apiVersion??null,registry,detail,scope]);
        const previous=cache.get(key);
        if (previous) {hits++;return previous;}
        let row:Dict;
        if (kind==='stack') {
          const role=input.role as StackRole;
          const observation=stackObservation(profile,name,role);
          const decision=stackDecision(profile,name,role);
          const dataRule=role==='recipe' && observation.aux!==undefined?capability(context(profile,format??profile.version),'recipe.data'):undefined;
          row={name,role,...from(decision),release:current?.sample??null,sample:observation.sample??null,
            ...(decision.source==='samples'?{status:'observed',sampleOnly:true}:{}),
            ...(dataRule?{dataField:from(dataRule)}:{}),
            source:decision.source??null,lookup:observation.alias??null,flat:observation.flat??null,
            variantRecipe:observation.proof??null,recipeVariant:dataRule?.status==='deprecated' && observation.sample && observation.flat?observation.key:null};
        } else if (kind==='itemOverride') {
          const table=stockItems(profile);
          if (name==='*') {
            check(!batch,'bad_args');
            row={name,status:'catalog',release:current?.sample??null,items:table.map(s=>s.name)};
          } else {
            const key=name.includes(':')?name:'minecraft:'+name;
            const sample=table.find(s=>s.name===key)??table.find(s=>s.canonical===key);
            row=sample?{name,...from(overrideDecision(profile,sample.name)),id:sample.name,
              path:'BP/'+stockPath(sample),format:sample.format,commandName:sample.canonical||null,release:current?.sample??null,
              fields:stockFields(sample).map(f=>f.component+(f.field?'.'+f.field:'')),observedIn:sample.observed,create:'item_create overrideItem:true'}
              :{name,allowed:false,status:'unknown',candidates:nearest(key,table.map(s=>s.name))};
          }
        } else if(kind==='particleComponent'||kind==='biomeComponent'){
          const family=kind==='particleComponent'?'particle':'biome';
          const registered=Object.hasOwn(inventory[family],short(name));
          const spec=registered?properties(profile,family,name):undefined;
          row={name,allowed:registered,writable:false,status:registered?'registered':'unknown',agentWritable:false};
          if(detail==='schema'&&spec)row.schema=JSON.parse(JSON.stringify(jsonDefinition(spec)));
        } else if(kind==='entityComponent'||kind==='blockComponent'||kind==='spawnCondition'){
          const family=kind==='spawnCondition'?'spawn':kind==='blockComponent'?'block':'entity';
          const id=short(name),registered=Object.hasOwn(inventory[family],id);
          const schema=registered?properties(profile,family,name):undefined;
          const rule=family==='spawn'?undefined:pickerRules(family).find(r=>r.key===name);
          const requires=family==='spawn'?(id==='permute_type'?'entityId':id==='spawn_event'?'entityEvent':undefined):
            family==='entity'&&needsLocalEvent(id)?'entityEvent':family==='entity'&&id==='addrider'?'rideable':
            family==='entity'&&['offspring','breedable','rideable','transformation'].includes(id)?'entityId':undefined;
          const writable=registered&&(family==='spawn'?spawnBasics.includes(id)||!!spawnFields(id,profile.version,'qa:owner',['qa:event']):!!rule&&!blockedReason(rule,profile,format!));
          row={name,allowed:writable,writable,...requires?{requires}:{},status:!registered?'unknown':family==='entity'?entityMode(profile,name):writable?'supported':schema?'editOnly':'source'};
          if(detail==='schema'){
            const encoded=schema?JSON.stringify(jsonDefinition(schema)):'null';
            if(schema&&bytes(encoded)<24000)row.schema=JSON.parse(encoded);else row.incomplete=true;
          }
        } else if (kind==='itemComponent') {
          const f=format!;
          let rows=tables.get(f);
          if (!rows) {
            rows=itemCatalog(profile,f);
            if (tables.size>=8) tables.clear();
            tables.set(f,rows);
          }
          const entry=rows.find(r=>r.key===name);
          if (!entry) row={name,status:'unknown',allowed:false,writable:false,
            candidates:nearest(name,rows.filter(r=>r.writable).map(r=>r.key))};
          else {
            row={name,...from(entry.decision),writable:entry.writable};
            if (entry.dedicated) row.dedicated=true;
            if (detail==='schema') {
              const schema=entry.writable && entry.schema ? JSON.stringify(entry.schema,(k,v)=>
                k==='description'||Array.isArray(v)&&v.length>40?undefined:v) : 'null';
              if (bytes(schema)<24000) row.schema=JSON.parse(schema);
              else row.incomplete=true;
              row.source=entry.source??null;
            }
          }
        } else if (kind==='module') {
          const stable=name===server?current?.server:name===ui?current?.ui:undefined;
          if (!moduleNames.includes(name)) {
            row={name,status:'unknown',allowed:false,reason:'Use a package name, not a language or manifest module type.',
              candidates:[...new Set([server,ui,...nearest(name,moduleNames)])]};
          } else {
            const version=String(input.apiVersion ?? stable ?? '');
            const available=detail==='versions'||!version ? availableModules(profile,name) : undefined;
            row={name,...from(moduleDecision(profile,name,version)),apiVersion:version || null,stable:stable ?? null,
              ...(available ? {available} : {})};
          }
        } else if (registry==='sound'||registry==='blockSound'||registry==='blockEvent'||registry==='terrain'||registry==='namedSound'||registry==='musicDefinitions'||registry==='locale'||registry==='texturePath') {
          const present=sampleKeys(profile,registry).has(name);
          row={name,registry,status:present?'declared':'unknown',sampleOnly:true,versions:keyVersions(registry,name)};
          if (!present) {
            const pool=sampleKeys(profile,registry);
            const dir=name.slice(0,name.lastIndexOf('/')+1);
            row.candidates=nearest(name,registry==='texturePath'?[...pool].filter(k=>k.startsWith(dir)):pool.keys());
          }
        } else if (registry==='potion') {
          const id=name.toLowerCase();
          const ctx=context(profile,format??profile.version);
          row=brewingPotions.includes(id)?{name,registry,...from(potionDecision(ctx,id))}:
            {name,registry,status:'unknown',allowed:false,candidates:nearest(id,brewingPotions.filter(v=>potionDecision(ctx,v).allowed))};
        } else if (registry==='biomeType') {
          const types=biomeTypes(profile),allowed=types.includes(name);
          row={name,registry,status:allowed?'documented':'unknown',allowed,
            ...(!batch?{values:[...types]}:allowed?{}:{candidates:nearest(name,types)})};
        } else if (registry==='biomeTag') {
          const info=tagSummary(profile,name,batch?6:100);
          row={name,registry,...info};
          if (info.status==='unknown') row.candidates=nearest(name,biomeTags(profile).keys());
        } else {
          const d=kind==='vanilla'?vanillaDecision(profile,name,registry):capability(profile,name);
          row={name,...from(d),...(input.registry?{registry}:{})};
          if (kind==='vanilla' && registry==='block' && !batch) {
            const states=vanillaStates(profile,name);
            if (states) row.states=states.map(({name,values})=>({name,values}));
          }
          if (d.status==='unknown') row.candidates=nearest(name,kind==='vanilla'?vanillaNames(profile,registry):featureNames());
        }
        if (cache.size>=192) cache.clear();
        if(String(kind).endsWith('Component')){
          const family=String(kind).slice(0,-9) as ComponentFamily;
          const projected=supportsComponent(family,name,'java');
          row.javaComponent=projected;
          const keys=componentKeys(family,name,'java');
          if(projected&&keys)row.javaFields=[...keys];
          if(scope!=='bedrock'&&projected&&object(row.schema)){
            const schema=row.schema;
            if(family==='block'&&name==='minecraft:material_instances'){
              restrictSchema(schema,['*']);
              const material=object(schema.properties)&&schema.properties['*'];
              if(object(material)){
                restrictSchema(material,keys!);
                if(object(material.properties))material.properties.render_method={type:'string',enum:[...sharedRenderMethods]};
              }
            }else if(keys)restrictSchema(schema,keys);
            else if(family==='item'&&name==='minecraft:use_animation')row.schema={type:'string',enum:['eat']};
          }
          if(!supportsComponent(family,name,scope)){
            row.allowed=false;row.writable=false;row.agentWritable=false;
            row.status='platform';delete row.schema;
          }else if(family==='block'){
            const fields=Object.hasOwn(blockToolFields,short(name))?blockToolFields[short(name)]:undefined;
            if(name==='minecraft:material_instances'&&capability(profile,'block.appearance').allowed&&properties(profile,'block',name)){
              row.allowed=true;row.status='supported';row.dedicated=true;
            }
            row.agentWritable=!!fields&&row.allowed===true;
            if(row.agentWritable)row.action={tool:'block_edit',fields:fields!};
          }else if(family==='item'){
            row.agentWritable=row.writable===true&&row.allowed===true;
            if(row.agentWritable)row.action={tool:'item_edit'};
          }else row.agentWritable=false;
        }
        cache.set(key,row);
        return row;
      }
      const results=names.map(lookup);
      const reused=hits===names.length;
      const unresolved=results.every(r=>r.status==='unknown');
      return {...base,...(batch?{results}:results[0]),...(unresolved?{unresolved:true}:{}),
        ...(reused?{reused:true}:{}),...(['biomeTag','sound','blockSound','blockEvent','terrain','namedSound','musicDefinitions','locale','texturePath'].includes(registry)?{sampleOnly:true}:
          registry==='biomeType'?{test:'is_biome'}:unresolved||reused?{next:'Use the item or script preview to validate the intended change. Do not probe unrelated names.'}:{})};
    }
  };
}
