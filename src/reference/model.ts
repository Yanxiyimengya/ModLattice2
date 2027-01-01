import type {ApiEntry,ApiMemberKind,Lesson,ReferenceTarget} from '../../electron/application/scriptHelp';
import type {Loader,Scope} from '../../electron/application/itemTargets';
import {t} from '../../electron/i18n';

export interface ReferenceContext {
  target:ReferenceTarget; symbol:string; warning?:boolean; scope?:Scope; loaders?:Loader[];
}
export const kinds=['all','lesson','type','method','property','event','component','enum','constant'] as const;
export const platforms=['targets','shared','java','native','extension','missing'] as const;
export type Kind=typeof kinds[number];
export type Platform=typeof platforms[number];
export type Topic={key:string;kind:ApiMemberKind|'lesson';title:string;search:string;api?:ApiEntry;lesson?:Lesson};
export const extension=(entry:ApiEntry)=>entry.module==='@modlattice/java';

export function matchesPlatform(api:ApiEntry,platform:Platform){
  const only=extension(api),java=api.java==='mapped'||api.java==='literal';
  switch(platform){
    case 'extension':return only;
    case 'shared':return !only&&java;
    case 'native':return !only;
    case 'java':return java;
    case 'missing':return !only&&api.java==='unmapped';
    default:return true;
  }
}
const mainTypes=['JavaServer','World','System','Player','Entity','Dimension','Block','BlockPermutation','ItemStack','Container','ActionFormData','ModalFormData'];
export function indexTopics(entries:ApiEntry[],lessons:Lesson[]){
  const topics:Topic[]=[],byKey=new Map<string,Topic>(),links=new Map<string,Topic>();
  const children=new Map<string,Topic[]>(),refs=new Map<string,Topic[]>();
  for(const lesson of [...lessons].sort((a,b)=>a.id.localeCompare(b.id))){
    const title=/^#\s+(.+)$/m.exec(lesson.text)?.[1]?.trim()||lesson.id;
    const row:Topic={kind:'lesson',title,lesson,key:lesson.id+'.md',search:(lesson.id+' '+lesson.text).toLowerCase()};
    topics.push(row);
    const prose=lesson.text.replace(/^(?:```|~~~)[^\n]*\n[\s\S]*?^(?:```|~~~)[ \t]*\r?$/gm,'');
    for(const match of prose.matchAll(/\]\(#api\/([\w.:]+)\)/g)){
      const hits=refs.get(match[1])??[];
      if(!hits.includes(row))hits.push(row);
      refs.set(match[1],hits);
    }
  }
  function rank(entry:ApiEntry){
    const index=mainTypes.indexOf(entry.id);
    return index!==-1?index:extension(entry)?15:entry.kind==='event'?entry.java==='mapped'?16:18:
      entry.kind==='component'?17:entry.kind==='type'||entry.kind==='enum'?19:20;
  }
  for(const api of [...entries].sort((a,b)=>rank(a)-rank(b)||a.id.localeCompare(b.id))){
    let key=api.id,overload=1;
    while(byKey.has(key))key=api.id+'#'+(++overload);
    const title=api.id+(overload>1?' · '+overload:'');
    const alias=api.owner?api.owner+'.'+api.name:'';
    const search=[api.module,api.id,alias,api.signature,api.description,api.fields?.join(' '),api.options?.join(' ')].join(' ').toLowerCase();
    const row:Topic={key,title,api,search,kind:api.kind};
    byKey.set(key,row);
    if(api.owner){
      const list=children.get(api.owner)??[];
      list.push(row);
      children.set(api.owner,list);
    }
    topics.push(row);
    for(const id of [api.id,alias])if(id&&!links.has(id.toLowerCase()))links.set(id.toLowerCase(),row);
  }
  for(const row of topics)byKey.set(row.key,row);
  function members(owner:string){
    const rows:Topic[]=[],visited=new Set<string>();
    let type:string|undefined=owner;
    while(type&&!visited.has(type)){
      visited.add(type);
      const shadowed=new Set(rows.map(r=>r.api?.name));
      rows.push(...(children.get(type)??[]).filter(r=>!shadowed.has(r.api?.name)));
      type=byKey.get(type)?.api?.base;
    }
    return rows;
  }
  function resolve(input:string){
    const name=input.replace(/^\.\//,'');
    if(name==='java')return byKey.get('JavaServer');
    if(name==='client')return byKey.get('JavaClient');
    const direct=byKey.get(name)??links.get(name.toLowerCase());
    if(direct||!name.includes('.'))return direct;
    const [owner,key,...rest]=name.toLowerCase().split('.');
    if(rest.length)return;
    return members(links.get(owner)?.key??owner).find(m=>m.api?.name.toLowerCase()===key);
  }
  function filter(query:string,kind:Kind,platform:Platform){
    const term=query.trim().toLowerCase().replace(/\(\)$/,'');
    const words=term.split(/\s+/).filter(Boolean),hit=resolve(term);
    const found=topics.filter(row=>(kind==='all'||row.kind===kind)&&
      (platform==='targets'||row.api&&matchesPlatform(row.api,platform))&&
      (row===hit||words.every(w=>row.search.includes(w))));
    if(!term)return found;
    const score=(row:Topic)=>row===hit?0:row.api?.name.toLowerCase()===term?1:
      row.title.toLowerCase().startsWith(term)?2:row.title.toLowerCase().includes(term)?3:4;
    return found.sort((a,b)=>score(a)-score(b));
  }
  return {topics,byKey,resolve,members,filter,refs};
}
export type Index=ReturnType<typeof indexTopics>;

export function differences(api:ApiEntry){
  const notes:string[]=[];
  if(extension(api)){
    const notes=[t('reference.javaOnly')];
    if(/message|sendTo/i.test(api.id))notes.push(t('reference.network'));
    else if(/^client\.|^Java(Client|Key)/.test(api.id))notes.push(t('reference.keys'));
    return notes;
  }
  if(api.name==='playerButtonInput'||api.id==='Player.inputInfo'||api.id.startsWith('InputInfo.'))
    return api.java==='mapped'?[t('reference.input')]:[t('reference.noBridge')];
  if(api.java==='unmapped')return [t('reference.noBridge')];
  if(api.java==='literal')return [t('reference.commands')];
  if(api.name==='startup'||/^(StartupEvent|CustomCommand|CommandPermissionLevel)/.test(api.id))
    return [t(/^CustomCommand(Origin|Source)/.test(api.id)?'reference.origin':'reference.registration')];
  if(api.java==='context')return [t('reference.shape')];
  if(/^(Explosion|BlockExplode)/.test(api.id)||['explosion','blockExplode'].includes(api.name))notes.push(t('reference.explosion'));
  if(/^ProjectileHit/.test(api.id)||api.name.startsWith('projectileHit'))notes.push(t('reference.projectile'));
  if(api.cancel)notes.push(t('reference.before'));
  if(api.kind==='event'){
    const name=api.name;
    if(name==='playerPlaceBlock')notes.push(t('reference.placement'));
    if(['itemUse','itemCompleteUse'].includes(name))notes.push(t('reference.use'));
    if(name.startsWith('playerInteract'))notes.push(t('reference.interact'));
    if(['entityHurt','entityDie'].includes(name))notes.push(t('reference.damage'));
    if(['entitySpawn','entityRemove','entityLoad'].includes(name))notes.push(t('reference.lifecycle'));
    if(/Changed?$|Sneaking$|^entityHeal|^entityTamed|^effectAdd|^playerSwingStart|^item(Start|Stop|Release)Use/.test(name))notes.push(t('reference.sample'));
  }
  if(api.module==='@minecraft/server-ui')notes.push(t('reference.forms'));
  if(/DynamicPropert/.test(api.name))notes.push(t('reference.persist'));
  if(api.id==='Player.playAnimation')notes.push(t('reference.animation'));
  if(api.id==='Entity.teleport'||api.id==='Entity.tryTeleport')notes.push(t('reference.teleport'));
  if(/^Container|^EntityInventory/.test(api.id))notes.push(t('reference.inventory'));
  if(/^system\.(run|waitTicks)/.test(api.id))notes.push(t('reference.timers'));
  if(['sendScriptEvent','scriptEventReceive'].includes(api.name))notes.push(t('reference.localEvent'));
  if(/^(Block|Dimension)/.test(api.id))notes.push(t('reference.blocks'));
  if(!notes.length)notes.push(t('reference.bridge'));
  return notes;
}

export function usage(api:ApiEntry){
  if(api.kind==='component')return api.signature;
  if(api.id==='client.registerKeyBinding')return 'client.registerKeyBinding({ id: "camp:ping", label: "Ping", defaultKey: "key.keyboard.g" });';
  if(api.id==='java.registerMessage')return 'java.registerMessage({ id: "camp:ping", direction: "both", version: 1, fields: { seq: "integer" } });';
  if(api.id==='client.sendToServer')return 'client.sendToServer("camp:ping", { seq: 1 });';
  if(api.id==='java.sendToPlayer')return 'java.sendToPlayer(player, "camp:ping", { seq: 1 });';
  if(api.id==='client.afterEvents.keyInput')return 'client.afterEvents.keyInput.subscribe(e => {\n  if (e.pressed) client.showActionBar(client.getKeyName(e.id));\n});';
  if(api.name==='messageReceive')return api.id+'.subscribe(e => console.log(e.id + " " + e.version));';
  if(api.name==='playerButtonInput')return api.id+'.subscribe(e => console.log(e.button), { buttons: [InputButton.Jump], state: ButtonState.Pressed });';
  if(['system.beforeEvents.startup','StartupEvent.customCommandRegistry','CustomCommandRegistry.registerCommand'].includes(api.id))
    return `import { system, CommandPermissionLevel, CustomCommandStatus } from "@minecraft/server";
system.beforeEvents.startup.subscribe(event => {
  event.customCommandRegistry.registerCommand({
    name: "camp:ping", description: "Ping",
    permissionLevel: CommandPermissionLevel.Any, cheatsRequired: false
  }, () => ({ status: CustomCommandStatus.Success, message: "Pong" }));
});`;
  if(api.id==='CustomCommandRegistry.registerEnum')return 'event.customCommandRegistry.registerEnum("camp:color", ["red", "blue"]);';
  if(api.id==='world.beforeEvents.explosion')return api.id+'.subscribe(event => {\n  const blocks = event.getImpactedBlocks();\n  event.setImpactedBlocks(blocks.filter(b => b.typeId !== "minecraft:chest"));\n});';
  if(api.id==='world.afterEvents.explosion')return api.id+'.subscribe(event => console.log(event.getImpactedBlocks().length));';
  if(api.id==='world.afterEvents.projectileHitEntity')return api.id+'.subscribe(event => console.log(event.getEntityHit().entity?.typeId));';
  if(api.id==='world.afterEvents.projectileHitBlock')return api.id+'.subscribe(event => console.log(event.getBlockHit().block.typeId));';
  if(!api.owner)return api.params?api.id+'('+api.params.map(p=>p.name).join(', ')+');':'';
  if(api.kind==='event')return api.id+'.subscribe(event => {\n  // '+(api.fields?.map(k=>'event.'+k).join(', ')||api.name)+'\n});';
  if(api.kind==='constant')return api.id;
  const prefix=api.id.startsWith(api.owner+'.')&&!api.signature.startsWith('static ')?api.id[0].toLowerCase()+api.id.slice(1):api.id;
  if(!api.params)return prefix;
  const args=api.params.slice(0,api.maxArgs).map(p=>p.name);
  return (api.name==='constructor'?'new '+api.owner:prefix)+'('+args.join(', ')+');';
}
