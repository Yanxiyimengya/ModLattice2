import { webAddress } from './input';
import { check, object, type Json } from './data';
import type { ApprovalRequest, Grants } from './authority';
import type { Access, Permission } from './protocol';

/** Trusted domain grants remain inside the process that issued them. */
export interface ProjectPermit {
  readonly permission?: Permission;
  readonly binding: Readonly<Record<string,Json>>;
  effect(name:string): Access | undefined;
  changesProject(name:string):boolean;
  allows(actor:string,access:Access,name:string): boolean;
  check(actor:string,request:ApprovalRequest): void;
}

const effects=new Map<string,Access>([
  ['external_audit','external'],['external_assets_authorize','external'],['external_assets','read'],['run_command','command'],['web_fetch','network'],['web_search','network']
]);
export function matchesAccess(grants:Grants,name:string,access:Access) {
  const effect=effects.get(name)??grants.project?.effect(name);
  if(grants.mcp?.includes(name))return access==='mcp'&&(!effect||effect==='mcp');
  if(effect!==undefined)return access===effect;
  // A project tool cannot grant itself read access by annotation. The
  // standalone host must issue exact names, including for delegated reads.
  return access==='read'&&(name==='find_tools'||(!grants.project&&grants.tools?.includes(name)===true));
}

// Only classify command surfaces. A resource name, recipe or documentation
// containing command-like text is not itself a request to run a program.
function commandReview(name:string,input:Json):boolean {
  if(!object(input))return false;
  const action=name.replace(/([a-z])([A-Z])/g,'$1_$2').toLowerCase();
  const nested=input.args??input.arguments??input.parameters;
  if(typeof input.tool==='string' && object(nested) && commandReview(input.tool,nested))return true;
  const command=input.command??input.cmd??input.commandLine??input.command_line??input.shell??input.executable;
  if(command===undefined && !/(^|[._/-])(bash|pwsh|powershell|shell|terminal|exec|cmd|command|sh|zsh)([._/-]|$)/.test(action))return false;
  const source=command??input.script??input.code;
  if(typeof source!=='string')return true;
  const args=input.args??input.argv??[];
  if(!Array.isArray(args)||!args.every(v=>typeof v==='string'))return true;
  const line=[source,...args].join(' ').trim();
  // Limit unattended shell calls to simple observations. Chaining,
  // redirection, interpreter code and unfamiliar commands need a decision.
  return !/^(?:pwd|whoami|get-location|(?:node|npm|git|python3?|tsc) --version|git (?:status(?: --short)?|diff --stat)|(?:dir|ls|get-childitem|echo)(?: [\p{L}\p{N}._ /:\\-]+)?)$/iu.test(line);
}

export function automatic(grants:Grants,req:ApprovalRequest) {
  const {capability,target,details:d}=req;
  const full=grants.permission==='full';
  if(capability==='network')
    check(object(d) && typeof d.url==='string' && webAddress(d.url)?.origin===target,'denied');
  if(capability==='command') {
    check(object(d) && target===d.command && (target==='node'||target==='tsc'||full&&target==='shell') && Array.isArray(d.args),'denied');
    if(!full && d.script && d.isolation!=='quickjs')return false;
  }
  // Deleting a resource may cascade into its model, texture and animations.
  // A failed edit never grants permission to destroy and rebuild the original.
  if(capability==='delete')return false;
  if(full)return true;
  if(grants.permission!=='autoReview')return false;
  return capability!=='mcp'||!object(d)||!commandReview(String(d.name??req.tool),d.arguments??{});
}
