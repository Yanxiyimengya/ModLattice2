import names from '../compatibility/molang-symbols.json';
import {normalizeMolangName,isMolangQueryAvailable,formatMolangSignature,getBedrockKnowledge} from './mct/knowledge/BedrockKnowledge';
import {molangParser,MOLANG_MATH} from './mct/langcore/molang/MolangParser';
import {molangDiagnosticGenerator} from './mct/langcore/molang/MolangDiagnostics';
import {BALANCE_ERROR,blankMolangLineComments,findBalancedStringArrays,findEmbeddedRegions,
  getDocumentFormatVersion,shiftDiagnostics} from './mct/lsp/BedrockLanguageService';
import type {IDiagnostic} from './mct/langcore/json/JsonDiagnostics';

const profiles=new Map(Object.entries(names.added).map(([v,extras])=>[v,new Set([...names.common,...extras])]));
export const documented=(target:string,name:string)=>profiles.get(target)?.has(normalizeMolangName(name));
export function symbols(target:string,engine:string,querySet:string) {
  const queries=getBedrockKnowledge().molang.queries.map(q=>({
    name:q.name,signature:formatMolangSignature(q),description:q.description,returns:q.returnType ?? 'float',
    documented:documented(target,q.name)===true,available:isMolangQueryAvailable(q,engine,querySet)
  }));
  return [...queries,...MOLANG_MATH.map(m=>({name:m.name,signature:m.syntax,description:m.description,
    returns:'float',documented:documented(target,m.name)===true,available:true}))];
}

export type Mode='value'|'statement';
export interface Finding extends IDiagnostic {pointer?:string}
export interface Scan {count:number;issues:Finding[];names:string[]}
const critical=new Set(['MOLANG_UNKNOWN_QUERY','MOLANG_QUERY_UNAVAILABLE','MOLANG_ARGUMENT_COUNT',
  'MOLANG_TARGET_UNKNOWN','MOLANG_DIVISION_BY_ZERO','MOLANG_POSSIBLE_COMPARISON']);
export const blocksGeneration=(i:Finding)=>i.severity===1 || critical.has(i.code??'');

// MCT handles engine signatures, query sets, tokenization and delimiters.
// Check additional common authoring errors without executing the expression.
function supplemental(text:string,target:string,mode:Mode,fragment:boolean,seen:Set<string>) {
  const problems:Finding[]=[];
  const add=(start:number,end:number,code:string,message:string,severity:1|2=1)=>{
    if (problems.length<12) problems.push({source:'Bedrock Molang',startLine:1,endLine:1,
      startColumn:start+1,endColumn:Math.max(start+1,end)+1,severity,code,message});
  };
  const {tokens}=molangParser.parse(text);
  const last=tokens.at(-1);
  if (!last && !fragment) add(0,1,'MOLANG_EMPTY','Expected a Molang expression.');
  const operators=['+','-','/','*','%','=','==','!=','>','<','<=','>=','&&','||','??','!',',','?','->',':'];
  const ends=[')',']','}',';',',',':'];
  const delimiters:string[]=[];
  const pairs:Record<string,string>={'(':')','[':']','{':'}'};
  for (const [idx,t] of tokens.entries()) {
    const prev=tokens[idx-1],next=tokens[idx+1];
    const value=t.value.toLowerCase();
    const problem=(message:string)=>add(t.start,t.end,'MOLANG_SYNTAX',message);
    if (t.type==='query'||t.type==='math') {
      const name=normalizeMolangName(t.fullIdentifier!);
      seen.add(name);
      if (documented(target,name)===false && (t.type==='query'?
        getBedrockKnowledge().molang.queries.some(q=>q.name===name):MOLANG_MATH.some(m=>m.name===name)))
        add(t.start,t.end,'MOLANG_TARGET_UNKNOWN',name+' is absent from the official '+target+' reference. Check the target before using it.',2);
    }
    if (fragment || t.type==='string') continue;
    if (Object.hasOwn(pairs,value)) delimiters.push(pairs[value]!);
    else if ([')',']','}'].includes(value) && delimiters.length && delimiters.pop()!==value) problem('Mismatched delimiters.');
    if (['query','variable','temp','math','context'].includes(t.type) && !t.fullIdentifier?.includes('.') && prev?.value!=='.')
      problem('Expected a member after the Molang namespace.');
    if (operators.includes(value) && (!next || ends.includes(next.value))) problem('Missing operand after '+value+'.');
    if (operators.includes(value) && !['+','-','!'].includes(value) &&
        (!prev || ['(','[','{',';'].includes(prev.value) || operators.includes(prev.value)))
      problem('Expected a value before '+value+'.');
    if (value==='=' && !['variable','temp'].includes(prev?.type??'') && tokens[idx-2]?.value!=='.')
      problem('Only v. and t. variables are writable. Use == for a comparison.');
    if (t.type==='identifier' && !['true','false'].includes(value) && prev?.value!=='.')
      problem('Unknown Molang identifier. Use a query, math function, or a scoped variable.');
    if (value==='return' && (!next || ends.includes(next.value))) problem('Return requires a value.');
    if (value==='.' && !next) problem('Expected a member name.');
    if (value===',' && prev?.value==='(') problem('Missing first argument.');
    if ((['number','query','variable','temp','context','math','string'].includes(t.type) || [')',']'].includes(value))
      && next && ['number','query','variable','temp','context','math','string'].includes(next.type))
      problem('Missing operator between values.');
  }
  if (!fragment && last) {
    const returns=tokens.some(t=>t.type==='keyword' && t.value.toLowerCase()==='return');
    const multi=tokens.some(t=>t.type==='semicolon');
    if ((returns || multi) && last.value!==';' && last.value!=='}')
      add(last.start,last.end,'MOLANG_TERMINATOR','End the final statement with a semicolon.');
    if (mode==='value' && multi && !returns)
      add(last.start,last.end,'MOLANG_RETURN','For a value use a single expression without a semicolon or end the statements with return <value>;');
  }
  return problems;
}

export function scanMolang(text:string,target:string,engine:string|undefined,options?:{
  standalone?:boolean;mode?:Mode;querySet?:string;extraOnly?:boolean
}):Scan {
  const names=new Set<string>(),issues:Finding[]=[];
  const extra=options?.extraOnly;
  let count=0;
  if (options?.standalone) {
    const source=blankMolangLineComments(text).replace(/[\r\n]/g,' ');
    const raw=extra?[]:molangDiagnosticGenerator.analyze(source,1,0,{minEngineVersion:engine??target,querySet:options.querySet});
    raw.push(...supplemental(source,target,options.mode??'value',false,names));
    for (const d of raw) {
      const pos=(col:number)=>{
        const before=text.slice(0,col-1);
        return {line:before.split('\n').length,column:before.length-before.lastIndexOf('\n')};
      };
      const start=pos(d.startColumn),end=pos(d.endColumn);
      issues.push({...d,startLine:start.line,startColumn:start.column,endLine:end.line,endColumn:end.column});
    }
    count=1;
  } else {
    const minEngineVersion=engine??getDocumentFormatVersion(text)??target;
    let balanced:Set<string>|undefined;
    for (const r of findEmbeddedRegions(text)) {
      if (r.kind!=='molang') continue;
      count++;
      const pointer='/'+r.path.map(k=>String(k).replace(/~/g,'~0').replace(/\//g,'~1')).join('/');
      const mode=r.path.some(k=>['initialize','pre_animation','on_entry','on_exit','timeline','pre_effect_script',
        'creation_expression','per_update_expression','initialization','per_render_expression'].includes(String(k)))?'statement':'value';
      const raw=extra?[]:molangDiagnosticGenerator.analyze(r.value,1,0,{minEngineVersion,querySet:r.querySet});
      const fragment=!!r.arrayKey && mode==='statement' && /[{}()[\]]/.test(r.value) &&
        molangParser.parse(r.value).errors.some(e=>BALANCE_ERROR.test(e.message)) &&
        (balanced??=findBalancedStringArrays(text)).has(r.arrayKey);
      raw.push(...supplemental(r.value,target,mode,fragment,names));
      const relevant=fragment?raw.filter(d=>d.code!=='MOLANG_PARSE_ERROR' || !BALANCE_ERROR.test(d.message)):raw;
      for (const d of shiftDiagnostics(relevant,r)) issues.push({...d,pointer});
    }
  }
  return {count,issues,names:[...names]};
}
