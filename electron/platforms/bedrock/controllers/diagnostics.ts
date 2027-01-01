import { object } from '../bedrock';
import { capability } from '../compatibility/bedrock';
import { checkVersion, versionNumber, type Context } from '../compatibility/target';
import type { ControllerKind } from '../compatibility/resources';
import type { Finding } from '../compatibility/inspect';
import { msg, type Message } from '../../../i18n';
import { entries, initial, list, root, type Path, type Data, type Controller } from './model';

// Only flag clear syntax errors here. The language service supplies query
// signatures and full Molang diagnostics. Preview support is a separate check.
export function syntax(value:string) {
  const tokens = value.replace(/'[^']*'/g,'0').trim();
  if (!tokens || /^[@/]/.test(tokens) || /['+\-*/&|=!<>?:,.]$/.test(tokens) || /'/.test(tokens)) return false;
  const stack:string[] = [];
  for (const ch of tokens) {
    const i = '([{'.indexOf(ch);
    if (i >= 0) stack.push(')]}'[i]);
    else if (')]}'.includes(ch) && stack.pop() !== ch) return false;
  }
  return !stack.length;
}
export function controllerFindings(kind:ControllerKind|'behaviorAnimation', doc:Data, target:Context, engine?:string) {
  const result:Finding[] = [];
  const bp = kind !== 'controller';
  const table = kind === 'behaviorAnimation' ? 'animations' : root;
  const add = (path:Path,message:Message,warning=false) => result.push({ path,message,code:'controller',level:warning?'warning':'error' });
  const shape = (path:Path) => add(path,msg('ac.structure',{field:String(path.at(-1))}));
  const side = (path:Path,field=String(path.at(-1))) => add(path,msg('ac.side',{field,pack:bp?'BP':'RP'}));
  const gate = (path:Path,key:string) => {
    const check = capability({...target,format:undefined},key);
    if (!check.allowed && check.reason) add(path,check.reason);
  };
  const version = checkVersion(doc?.format_version,target.version);
  if (version) add(['format_version'],version);
  else if (versionNumber(doc.format_version) < versionNumber('1.10.0')) add(['format_version'],msg('ac.legacy'),true);
  function expression(path:Path,value:unknown) {
    if (typeof value === 'number' && Number.isFinite(value)) return;
    if (typeof value !== 'string' || !syntax(value)) { add(path,msg('ac.molang')); return; }
    const script = value.replace(/'[^']*'/g,'');
    for (const [,query] of script.toLowerCase().matchAll(/\b(?:q|query)\.(\w+)/g)) {
      if (query === 'state_time') gate(path,'controller.state_time');
      if (['client_memory_tier','client_max_render_distance','server_memory_tier'].includes(query))
        gate(path,'controller.device_query');
      if ((bp ? ['client_max_render_distance','client_memory_tier'] : ['server_memory_tier','anger_level']).includes(query))
        side(path,'query.'+query);
    }
  }
  function event(path:Path,row:unknown) {
    if (typeof row !== 'string' || !row.trim()) { shape(path); return; }
    const text = row.trim();
    if (/^[@/]/.test(text)) {
      if (!bp) return side(path,text.slice(0,40));
      if (text.startsWith('@') && !/^@s\s+[\w.:-]+$/.test(text) || /^\/(?:\s|$)/.test(text)) add(path,msg('ac.event'));
      if (/^\/schedule\s+delay\b/i.test(text)) gate(path,'controller.schedule_delay');
      if (engine && /^\/execute\s+/i.test(text)) {
        const modern = versionNumber(engine) >= versionNumber('1.19.50');
        if (modern ? /^\/execute\s+@/i.test(text) : /^\/execute\s+(as|at|run|if|unless|positioned|in|facing|rotated|align|anchored)\b/i.test(text))
          add(path,msg('ac.execute',{engine}));
      }
    } else expression(path,text);
  }
  const format = doc?.[table];
  if (!object(format) || !Object.keys(format).length) { add([table],msg(table === root ? 'ac.shape':'errors.animations')); return result; }
  for (const [id,controller] of Object.entries(format)) {
    const base = [table,id];
    if (!object(controller)) { shape(base); continue; }
    if (kind === 'behaviorAnimation') {
      if (controller.animation_length !== undefined && (typeof controller.animation_length!=='number' || !Number.isFinite(controller.animation_length) || controller.animation_length<0))
        shape([...base,'animation_length']);
      if (controller.loop !== undefined && typeof controller.loop!=='boolean' && controller.loop!=='hold_on_last_frame') shape([...base,'loop']);
      for (const field of ['bones','sound_effects','particle_effects']) if (field in controller) side([...base,field]);
      if (controller.timeline !== undefined && !object(controller.timeline)) shape([...base,'timeline']);
      for (const [time,value] of Object.entries(controller.timeline ?? {})) {
        const at = [...base,'timeline',time];
        if (!time.trim() || !Number.isFinite(+time) || +time < 0) shape(at);
        else if (typeof controller.animation_length==='number' && controller.animation_length>0 && +time>controller.animation_length) add(at,msg('ac.timeRange'),true);
        if (Array.isArray(value)) value.forEach((v,i) => event([...at,i],v));
        else event(at,value);
      }
      continue;
    }
    if (!/^controller\.animation\..+/.test(id)) add(base,msg('ac.invalidId'),true);
    const states = controller.states;
    if (!object(states) || !Object.keys(states).length) { add([...base,'states'],msg('ac.shape')); continue; }
    const start = controller.initial_state ?? 'default';
    if (typeof start !== 'string' || !Object.hasOwn(states,start) || controller.initial_state === null)
      add([...base,'initial_state'],msg('ac.initialMissing',{name:String(start)}));
    for (const [name,state] of Object.entries(states)) {
      const at = [...base,'states',name];
      if (!object(state) || !name.trim()) { shape(at); continue; }
      for (const field of ['animations','transitions','on_entry','on_exit','sound_effects','particle_effects']) {
        if (state[field] !== undefined && !Array.isArray(state[field])) shape([...at,field]);
      }
      for (const field of ['animations','transitions'] as const) {
        list(state[field]).forEach((row,i) => {
          if (typeof row === 'string' ? !row.trim() : !object(row) || !Object.keys(row).length) shape([...at,field,i]);
        });
        for (const row of entries(state[field])) {
          const path = [...at,field,row.index];
          if (!row.name.trim()) shape(path);
          if (field === 'transitions' && !Object.hasOwn(states,row.name))
            add(path,msg('ac.targetMissing',{name:row.name}));
          if (row.expression !== undefined) expression([...path,row.name],row.expression);
        }
      }
      for (const field of ['on_entry','on_exit']) list(state[field]).forEach((row,i) => event([...at,field,i],row));
      if (bp) {
        for (const field of ['blend_transition','blend_via_shortest_path','particle_effects','sound_effects'])
          if (field in state) side([...at,field]);
      } else {
        const blend = state.blend_transition;
        if (blend !== undefined && !(typeof blend === 'number' && Number.isFinite(blend) && blend >= 0)
          && !(object(blend) && Object.keys(blend).length && Object.entries(blend).every(([x,y]) => Number.isFinite(+x) && +x>=0 && Number.isFinite(y))))
          shape([...at,'blend_transition']);
        if ('blend_via_shortest_path' in state && typeof state.blend_via_shortest_path !== 'boolean') shape([...at,'blend_via_shortest_path']);
        for (const field of ['particle_effects','sound_effects']) list(state[field]).forEach((row,i) => {
          const path = [...at,field,i];
          if (typeof row === 'string' ? !row.trim() : !object(row) || typeof row.effect !== 'string' || !row.effect.trim()) shape(path);
          if (object(row) && row.locator !== undefined && typeof row.locator !== 'string') shape([...path,'locator']);
          if (field === 'particle_effects' && object(row)) {
            if (row.pre_effect_script !== undefined) expression([...path,'pre_effect_script'],row.pre_effect_script);
            if (row.bind_to_actor !== undefined && typeof row.bind_to_actor !== 'boolean') shape([...path,'bind_to_actor']);
          }
        });
      }
      if (object(state.variables)) for (const [key,value] of Object.entries(state.variables))
        if (object(value) && value.input !== undefined) expression([...at,'variables',key,'input'],value.input);
    }
  }
  return result;
}
