import { record } from '../../../serialization/values';
import { msg, type Message } from '../../../i18n';
import { modules } from './snapshots.json';
import { denied, experimental, platformIssue, release, supported, unknown, versionNumber,
  type Decision, type Target } from './target';

export function moduleDecision(target: Target, name: string, version: string): Decision {
  const profile = release(target.version);
  const bad = platformIssue(target);
  if (bad) return denied(bad);
  if (!profile) return unknown(name,target.version);
  const incompatible = () => denied(msg('compatibility.api',{name,version:String(version),target:target.version}),'sdk');
  if (name === '@minecraft/vanilla-data' || name === '@minecraft/common') return incompatible();
  const entry = modules.find(e => e.name === name && e.version === version && (!e.game || e.game === target.version));
  if (!entry) return modules.some(e => e.name === name) ? incompatible() : unknown(name,target.version);
  if (entry.game) return experimental(target,name+' '+version,'betaApis','sdk');
  const limit = name === '@minecraft/server' ? profile.server : name === '@minecraft/server-ui' ? profile.ui : undefined;
  if (limit ? versionNumber(version) > versionNumber(limit) :
    entry.released && versionNumber(target.version) < versionNumber(entry.released)) return incompatible();
  return supported('sdk');
}
export function availableModules(target:Target,name:string) {
  return [...new Set(modules.filter(m => m.name === name && moduleDecision(target,name,m.version).allowed)
    .map(m=>m.version))].sort((a,b)=>versionNumber(b)-versionNumber(a));
}
// A generated scripts/main.js entry may supply the stable default, never override an explicit dependency.
export function implicitServer(target:Target, manifest:unknown, hasMain:boolean) {
  const {modules,dependencies} = record(manifest);
  if (!hasMain || platformIssue(target) || !Array.isArray(modules) || !modules.some(m=>m?.type==='data') ||
      modules.some(m=>m?.type==='script') || Array.isArray(dependencies) && dependencies.some(d=>d?.module_name==='@minecraft/server')) return;
  const version = release(target.version)?.server;
  if (version) return {module_name:'@minecraft/server',version};
}
export type ModuleIssue = { index:number; field:string; reason:Message; warning?:boolean };
export function resolveModules(target: Target, dependencies: unknown) {
  const issues: ModuleIssue[] = [];
  const selected = new Map<string,typeof modules[number]>();
  const declared = new Map<string,number>();
  if (Array.isArray(dependencies)) dependencies.forEach((dep,index) => {
    const name = dep?.module_name;
    if (typeof name !== 'string' || !name.startsWith('@minecraft/')) return;
    if (declared.has(name)) {
      selected.delete(name);
      issues.push({index,field:'module_name',reason:msg('compatibility.duplicate',{name})});
      return;
    }
    declared.set(name,index);
    const result = moduleDecision(target,name,dep.version);
    if (result.reason) issues.push({index,field:'version',reason:result.reason,
      warning:result.allowed || result.status === 'unknown'});
    if (result.allowed) selected.set(name,modules.find(e=>e.name===name && e.version===dep.version && (!e.game || e.game===target.version))!);
  });
  let common = 0;
  for (const entry of selected.values()) {
    for (const [name, range] of Object.entries(entry.requires) as [string,string][]) {
      if (name === '@minecraft/common') common = Math.max(common,versionNumber(range.replace(/^\^/,'')));
      else if (name !== '@minecraft/vanilla-data') {
        const peer = selected.get(name);
        if (!peer || !range.split(/\s*\|\|\s*/).some(part => {
          const expected = part.replace(/^\^/, '');
          if (expected.includes('-beta')) return expected === peer.version + '.' + target.version + '-stable';
          return peer.version === expected || (part.startsWith('^') && expected.split('.')[0] === peer.version.split('.')[0]
            && versionNumber(peer.version) >= versionNumber(expected));
        })) issues.push({index:declared.get(entry.name)!,field:'version',reason:msg('compatibility.peer',{name:entry.name,peer:name,range})});
      }
    }
  }
  return { selected, common, issues };
}
