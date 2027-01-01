import {parseTree,type ParseError} from 'jsonc-parser';
import {evaluate} from '../../animation/molang';
import {targetContext} from '../../compatibility/target';
import {zh} from '../../../../i18n/agent';
import {normalizeMolangName} from '../../language/mct/knowledge/BedrockKnowledge';
import {blocksGeneration,scanMolang,symbols,type Scan} from '../../language/molang';
import {projectPath} from '../../../../agent/content';
import {check,clean,record,type Dict} from '../../../../agent/core/data';
import type {Tool} from '../../../../agent/core/protocol';
import {choice,int,shape,str} from '../../../../agent/core/schema';
import type {Catalog} from '../../bedrock';
import {view,type Session} from './batch';
import {nearest} from './compatibility';
import {checkedText} from '../../../../agent/local/text';

const scope=choice('default','tags','world_gen');
const tags=zh['agent.molangTags'].split(' ');
const sample=(report:Scan,engine:string,target:string,querySet:string)=>{
  const {issues,names,count}=report;
  const errors=issues.filter(blocksGeneration);
  const warnings=issues.filter(i=>i.severity===2 && !blocksGeneration(i));
  const result=[...errors,...warnings].slice(0,8).map(d=>({
    code:d.code??'molang',line:d.startLine,column:d.startColumn,level:blocksGeneration(d)?'error':'warning',
    message:clean(d.message).slice(0,260),...(d.pointer?{pointer:d.pointer}:{}),
  }));
  const missing=errors.find(i=>i.code==='MOLANG_UNKNOWN_QUERY'||i.code==='MOLANG_UNKNOWN_MATH');
  const term=missing?.message.match(/"([^"]+)"/)?.[1];
  const candidates=term ? nearest(normalizeMolangName(term),symbols(target,engine,querySet)
    .filter(m=>m.available && m.documented).map(m=>m.name)) : [];
  return {verified:!errors.length,expressions:count,symbols:names.slice(0,16),...(candidates.length?{candidatesForSymbol:candidates}:{}),
    diagnostics:{errors:errors.length,warnings:warnings.length,issues:result}};
};
function packEngine(catalog:Catalog,path:string,target:string) {
  return (catalog.roots.rp!==undefined && path.startsWith(catalog.roots.rp)?
    catalog.resourceEngine:catalog.behaviorEngine) ?? target;
}
export function embedded(catalog:Catalog,path:string,text:string,target:string) {
  const engine=packEngine(catalog,path,target);
  return sample(scanMolang(text,target,engine),engine,target,'default');
}
export function molangTools(s:Session):Tool[] {
  return [
    {name:'molang_api',version:'1',access:'read',tags,
      description:'Look up Molang query or math functions with signatures, usage and target availability. Accepts q. aliases. Omit query for syntax. Use names to look up several exact symbols together.',
      input:shape({query:str(90),names:{type:'array',items:str(90),minItems:1,maxItems:10},querySet:scope,
        pack:choice('BP','RP'),offset:int(0,10000)},[]),
      async run(args,ctx):Promise<Dict> {
        const {catalog,project}=await view(s,ctx);
        const target=project.version;
        check(targetContext(project).known,'unsupported');
        const engine=(args.pack==='BP'?catalog.behaviorEngine:catalog.resourceEngine)??target;
        const querySet=String(args.querySet??'default');
        const base={target,engine,querySet};
        const q=normalizeMolangName(String(args.query??''));
        if (!q && !args.names) return {...base,syntax:[
          'In JSON use a Molang string. q. reads a query, v. stores a variable, t. is temporary and c. is context. Strings inside Molang use single quotes.',
          'A single value has no trailing semicolon. Use degrees for math.sin and math.cos. Multiple statements returning a value must finish with return and a semicolon.',
          'Use assignments in statement fields such as pre_animation. Query availability depends on the pack, engine and execution context.'
        ],examples:{rotation:'math.sin(q.anim_time * 360) * 15',condition:'q.is_on_ground && q.ground_speed > 0.1',
          value:'t.x = q.ground_speed; return math.clamp(t.x, 0, 1);',statement:'v.moving = q.ground_speed > 0.1;'}};
        const entries=symbols(target,engine,querySet);
        const row=(e:typeof entries[number])=>({name:e.name,signature:e.signature,returns:e.returns,
          description:clean(e.description).slice(0,230),allowed:e.documented && e.available,
          ...(!e.documented?{reason:'Not confirmed by the reference for this target.'}:!e.available?{reason:'Outside this query set or engine range.'}:{})});
        if (Array.isArray(args.names)) {
          check(!q&&!args.offset,'bad_args');
          const matches=[...new Set(args.names.map(n=>normalizeMolangName(String(n))))].map((name):Dict=>{
            const e=entries.find(r=>r.name===name);
            return e?row(e):{name,allowed:false,candidates:nearest(name,entries.filter(k=>k.documented && k.available).map(k=>k.name))};
          });
          return {...base,count:matches.length,matches};
        }
        const exact=entries.find(e=>e.name===q);
        const filtered=exact?[exact]:entries.filter(e=>e.documented && e.available && e.name.includes(q))
          .sort((a,b)=>a.name.length-b.name.length);
        const offset=Number(args.offset??0);
        return {...base,count:filtered.length,matches:filtered.slice(offset,offset+8).map(row),
          next:filtered.length>offset+8?offset+8:null,
          ...(!filtered.length?{candidatesForSymbol:nearest(q,entries.filter(e=>e.documented && e.available).map(e=>e.name))}:{})};
      }},
    {name:'molang_check',version:'1',access:'read',tags,
      description:'Check one Molang expression OR an indexed JSON/.molang path including drafts. For numeric preview optionally supply valuesJson mapping query or variable names to numbers. Only the safe numeric subset is evaluated.',
      input:shape({expression:str(4096),path:str(256),mode:choice('value','statement'),querySet:scope,pack:choice('BP','RP'),
        valuesJson:str(1400)},[]),
      async run(args,ctx):Promise<Dict> {
        const {catalog,project,files}=await view(s,ctx);
        const target=project.version;
        check(targetContext(project).known,'unsupported');
        const path=String(args.path??'');
        check(Boolean(path)!==Boolean(args.expression),'bad_args');
        if (path) {
          check(projectPath(path) && /\.(jsonc?|molang)$/i.test(path) && catalog.entries.some(e=>e.path===path&&!e.folder),'not_found');
          check(!args.valuesJson&&!args.pack&&!args.querySet,'bad_args');
          const {text,revision,dirty}=await files.source(path,ctx);
          const engine=packEngine(catalog,path,target);
          const standalone=/\.molang$/i.test(path);
          if (!standalone) {
            check(!args.mode,'bad_args');
            const errors:ParseError[]=[];
            const tree=parseTree(text,errors,{allowTrailingComma:/\.jsonc$/i.test(path)});
            if (!tree || errors.length) return {path,target,engine,revision,dirty,expressions:0,verified:false,
              issue:'Invalid JSON. Fix the document before checking embedded expressions.',offset:errors[0]?.offset??0};
          }
          const result=standalone ? sample(scanMolang(text,target,engine,
            {standalone:true,mode:args.mode==='value'?'value':'statement'}),engine,target,'default') : embedded(catalog,path,text,target);
          return {path,target,engine,revision,dirty,...result,...(!result.expressions?{
            verified:false,issue:'No recognized Molang fields. Check the expression directly.'}:{})};
        }
        const engine=(args.pack==='BP'?catalog.behaviorEngine:catalog.resourceEngine)??target;
        const expression=checkedText(String(args.expression));
        const querySet=String(args.querySet??'default'), mode=args.mode==='statement'?'statement':'value';
        const report=sample(scanMolang(expression,target,engine,{standalone:true,mode,querySet}),engine,target,querySet);
        const result:Dict={target,engine,querySet,mode,...report};
        if (args.valuesJson && report.verified) {
          const values=record(String(args.valuesJson),1400);
          check(Object.keys(values).length<=24 && mode==='value','bad_args');
          const inputs:Record<string,number>=Object.create(null);
          for (const [k,v] of Object.entries(values)) {
            const key=normalizeMolangName(k);
            check(/^(query|variable|context)\.\w+$/.test(key) && typeof v==='number' && Number.isFinite(v) && !Object.hasOwn(inputs,key),'bad_args');
            inputs[key]=v;
          }
          const preview=evaluate(expression,inputs);
          result.evaluated=preview!==undefined;
          if (preview!==undefined) result.value=preview;
        }
        return result;
      }}
  ];
}
