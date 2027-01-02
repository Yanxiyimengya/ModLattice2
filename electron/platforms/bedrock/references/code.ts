import path from 'node:path';
import {sceneArgument} from '../native/dialogue';
import { collectIdentifierReferences } from '../language/mct/lsp/BedrockLanguageService';
import { getExecutedCommandSegments } from '../language/mct/langcore/mcfunction/CommandSegments';
import { findStaticScriptLiterals, scanScript } from '../language/mct/langcore/javascript/ScriptCodeScan';
import { analyzeScriptApi } from '../language/mct/langcore/javascript/ScriptApiProvenance';
import type { Roots } from '../bedrock';
import { scriptSpecifier } from '../../../vfs/scripts';
import type { Definition, Facts, Field, Registry } from './graph';
import { canonical } from './scan';

function command(file: Facts, text: string, field: Field, offset?: (n: number)=>number, from?: Definition) {
  const add = (type: Registry, value: string, start: number, end: number) => {
    const id = canonical(type, type === 'loot' ? 'loot_tables/' + value : value);
    file.uses.push({ type, id, value, path:file.path, field, from,
      span: offset && [offset(start),offset(end)] });
  };
  for (const r of collectIdentifierReferences('command.mcfunction',text))
    add(r.kind === 'item' ? 'stack' : r.kind,r.name,r.start,r.end);
  for (const segment of getExecutedCommandSegments(text)) {
    const {name,args,offset:pos}=segment;
    const arg = (type: Registry, i: number) => {
      const token = args[i];
      if (!token) return;
      const quoted = Number(token.value.startsWith('"'));
      add(type,token.value.replace(/^"|"$/g,''),pos+token.start+quoted,pos+token.end-quoted);
    };
    if (name === 'loot') {
      const i = args.findIndex(a=>a.value === 'loot');
      if (i >= 0) arg('loot',i+1);
    }
    if (name === 'particle') arg('particle',0);
    if (name === 'playsound') arg('sound',0);
    if (name === 'stopsound') arg('sound',1);
    if (name === 'playanimation') arg('animation',1);
    if (name === 'recipe') arg('recipe',2);
    if (name === 'function') arg('function',0);
    if (name === 'camera' && args[1]?.value==='set') arg('camera',2);
    if (name === 'aimassist' && args[1]?.value==='set') arg('aimPreset',6);
    if (name === 'structure' && args[0]?.value==='load') arg('structure',1);
    if (name === 'place') {
      if (args[0]?.value==='feature') arg('feature',1);
      if (args[0]?.value==='featurerule') arg('featureRule',1);
      if (args[0]?.value==='structure') arg('jigsaw',1);
      if (args[0]?.value==='jigsaw') arg('templatePool',1);
    }
    const scene=sceneArgument(segment);
    if (scene) {
      if (/[\x00-\x1f${}]/.test(scene.value)||args.length>4)
        file.dynamic.push({path:file.path,field,span:offset&&[offset(scene.start),offset(scene.end)],
          call:'dialogue '+scene.action,types:['dialogue']});
      else add('dialogue',scene.value,scene.start,scene.end);
    }
    if (name==='fog' && args[1]?.value==='push') arg('fog',2);
  }
}

export function embeddedCommands(file: Facts, doc: unknown) {
  const walk = (v: unknown, field: Field) => {
    if (Array.isArray(v)) return void v.forEach((x,i)=>walk(x,[...field,i]));
    if (v && typeof v === 'object') {
      for (const [k,child] of Object.entries(v)) walk(child,[...field,k]);
    } else if (typeof v === 'string') {
      const keys = field.filter(k=>typeof k==='string');
      if (keys.at(-1)==='command' && (keys.includes('queue_command') || keys.includes('run_command')) ||
          ['commands','on_open_commands','on_close_commands'].includes(keys.at(-1)!) && keys[0]==='minecraft:npc_dialogue' ||
          v.trimStart().startsWith('/') && (keys[0]==='animations' && keys[2]==='timeline' ||
          keys[0]==='animation_controllers' && ['on_entry','on_exit'].includes(keys.at(-1)!))) {
        const owner=keys[0]==='minecraft:npc_dialogue' ? file.definitions[Number(field[2])] : file.definitions.find(d=>d.id===keys[1]);
        command(file,v,field,i=>i,owner ?? file.definitions[0]);
      }
    }
  };
  walk(doc,[]);
}
export function scanCode(file: Facts, text: string, roots: Roots) {
  const source = text.replace(/^\uFEFF/,'');
  if (file.kind !== 'script') {
    let base = 0;
    for (const line of source.split('\n')) {
      command(file,line,[],i=>base+i,file.definitions[0]);
      base += line.length + 1;
    }
    return;
  }
  const scan = scanScript(source);
  const api = analyzeScriptApi(source,scan);
  const from = file.definitions[0];
  const seen = new Set<string>();
  const add = (type:Registry, value:string, start:number, end:number, id=canonical(type,value)) => {
    const key = type+'/'+start;
    if (seen.has(key)) return;
    seen.add(key);
    file.uses.push({type,id,value,path:file.path,field:[],span:[start,end],from});
  };
  // Receiver and import provenance come from the same scanner used for F12.
  for (const r of collectIdentifierReferences(file.path,source))
    add(r.kind === 'item' ? 'stack' : r.kind,r.name,r.start,r.end);
  const literals = new Map(findStaticScriptLiterals(source,scan).map(v=>[v.offsets[0]-1,v]));
  for (const [start,{value, offsets}] of literals) {
    const prefix = scan.code.slice(Math.max(0,start-128),start).trimEnd();
    if ((!/^\.\.?\//.test(value)&&!scriptSpecifier(value)) || !/(?:\b(?:import|from)|\b(?:import|require)\s*\()$/.test(prefix) ||
        prefix.endsWith('(') && !/^\s*[,)]/.test(scan.code.slice(offsets.at(-1)!+1))) continue;
    const native = value.startsWith('/')?value.slice(1):path.posix.join(path.posix.dirname(from.id),value);
    if (native.startsWith('../') || roots.bp === undefined) continue;
    const candidates = /\.[cm]?[jt]s$/i.test(native) ? [native] : [native+'.js',native+'/index.js'];
    for (const [i,candidate] of candidates.entries())
      file.uses.push({type:'script',id:canonical('script',candidate),value,path:file.path,field:[],
        span:[offsets[0],offsets.at(-1)!],from,fallbackFor:i ? candidates[0] : undefined});
  }
  const calls: Record<string, Registry[]> = {
    runCommand:[],runCommandAsync:[],ItemStack:['item','block'],spawnEntity:['entity'],resolve:['block'],
    setType:['block'],spawnParticle:['particle'],playSound:['sound'],playAnimation:['animation'],import:['script'],
  };
  for (const match of scan.code.matchAll(/(\??\.\s*|\bnew\s+|\b)(runCommand(?:Async)?|ItemStack|spawnEntity|resolve|setType|spawnParticle|playSound|playAnimation|import)\s*\(\s*/g)) {
    const start = match.index+match[0].length;
    const name = match[2], types = calls[name];
    const literal = literals.get(start);
    if (!literal || !/^\s*[,)]/.test(scan.code.slice(literal.offsets.at(-1)!+1))) {
      if (name==='resolve' && !/BlockPermutation\s*$/.test(scan.code.slice(0,match.index))) continue;
      file.dynamic.push({path:file.path,field:[],span:[match.index,start],types,call:name});
      continue;
    }
    if (!api?.isApiCall(match.index)) continue;
    const { value, offsets } = literal;
    if (name.startsWith('runCommand')) {
      const first = file.uses.length;
      command(file,value,[],i=>offsets[i],from);
      // The language service already included the command's typed identifiers.
      for (let i=file.uses.length-1;i>=first;i--) if (seen.has(file.uses[i].type+'/'+file.uses[i].span![0])) file.uses.splice(i,1);
    } else if (['spawnParticle','playSound','playAnimation'].includes(name)) add(types[0],value,offsets[0],offsets.at(-1)!);
  }
}
