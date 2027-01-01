import { read } from '../../../serialization/values';
import {strictJson,pretty,patch} from '../bedrock';
import {contentVersion,versionNumber,type Target} from '../compatibility/target';
import {languageCatalog,validateLanguageFiles} from '../native/languageFiles';
import {inspectNative} from '../compatibility/inspect';
import type {PackagePart,PackWarnings} from '../compatibility/report';
import {failure,msg,type SimpleKey} from '../../../i18n';
import {readCompound,type Node} from '../native/nbt';
import {packIdentity,packLinks,packVersion,validUUID,type PackIdentity} from '../native/manifest';

type Files=Record<string,Uint8Array>;
const decoder=new TextDecoder('utf-8',{fatal:true});
const json=(data:Uint8Array)=>strictJson(decoder.decode(data));
const locales='texts/languages.json',english='texts/en_US.lang';

export function makeTemplate(files:Files,target:Target,name:string,id:string,module:string,warnings:PackWarnings,randomSeed=false) {
  const version=[1,0,0];
  files['manifest.json']=Buffer.from(pretty({format_version:2,
    header:{name:'pack.name',description:'pack.description',uuid:id,version,
      base_game_version:contentVersion(target).split('.').map(Number),lock_template_options:false,
      ...randomSeed?{allow_random_seed:true}:{}},
    modules:[{type:'world_template',uuid:module,version}]}));
  try {
    if (!files[locales]) files[locales]=Buffer.from(pretty(['en_US']));
    else {
      const list=json(files[locales]);
      if (!languageCatalog(list)) throw failure('errors.languageList');
      if (!list.includes('en_US')) files[locales]=Buffer.from(patch(Buffer.from(files[locales]).toString('utf8'),[list.length],'en_US'));
    }
  } catch (error) {warnings.capture(locales,error,'language');}
  try {
    const text=files[english]?decoder.decode(files[english]):'';
    const lines=['pack.name','pack.description'].filter(key=>!text.split(/\r?\n/).some(line=>line.startsWith(key+'=')));
    if (lines.length) {
      const eol=text.includes('\r\n')?'\r\n':'\n';
      const title=name.replace(/[\t\r\n]|##/g,' ').trim() || 'World';
      const extra=(text && !text.endsWith('\n')?eol:'')+lines.map(key=>key+'='+title+eol).join('');
      files[english]=Buffer.concat([files[english]??new Uint8Array(),Buffer.from(extra)]);
    }
  } catch(error) {warnings.capture(english,error,'language');}
}

// The caller excludes db/ only from the in-memory archive. Never change
// level.dat, rewrite the source template or touch the world's database.
export function setRandomSeed(files:Files,warnings:PackWarnings) {
  const path='manifest.json';
  try {
    const raw=files[path],doc=json(raw);
    if (!Array.isArray(doc?.modules) || !doc.modules.some((m:unknown)=>read(m,'type')==='world_template') ||
        !doc.header || typeof doc.header!=='object' || Array.isArray(doc.header) ||
        doc.header.allow_random_seed!==undefined && typeof doc.header.allow_random_seed!=='boolean')
      throw failure('native.worldSeedField');
    if (doc.header.allow_random_seed!==true)
      files[path]=Buffer.from(patch(Buffer.from(raw).toString('utf8'),['header','allow_random_seed'],true));
  } catch(error) {warnings.capture(path,error,'manifest');}
}

// Only read the compatibility tags. The header, payload, old level data,
// LevelDB files and embedded packs are never migrated or rewritten.
function levelVersion(bytes:Uint8Array) {
  const file=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if (file.length<12) throw failure('native.worldHeader');
  const storage=file.readUInt32LE(0),size=file.readUInt32LE(4);
  if (!storage || (size!==file.length-8 && !(storage===8 && size===file.length-16))) throw failure('native.worldHeader');
  const data=file.subarray(8,8+size);
  const root=readCompound(data,{MinimumCompatibleClientVersion:true,lastOpenedWithVersion:true},16*1024*1024);
  function version(n?:Node) {
    if (n?.type!==9 || n.subtype!==3 || !n.count || n.count<3) return;
    const result=[0,1,2].map(i=>data.readInt32LE(n.start+5+4*i)).join('.');
    if (versionNumber(result)) return result;
  }
  return {storage,minimum:version(root.MinimumCompatibleClientVersion),opened:version(root.lastOpenedWithVersion)};
}

export function checkWorld(files:Files,target:Target,warnings:PackWarnings):PackagePart {
  const paths=Object.keys(files);
  const template=Object.hasOwn(files,'manifest.json');
  const summary:PackagePart={role:template?'template':'world',files:paths.length,
    bytes:Object.values(files).reduce((n,b)=>n+b.byteLength,0),embedded:0};
  const issue=(path:string,key:SimpleKey,field:(string|number)[]=[],warning=false)=>{
    const row={path,field,code:'world',message:msg(key)};
    if (warning) warnings.add(row);
    else warnings.block(row);
  };
  if (!files['level.dat']) issue('level.dat','errors.worldData');
  else {
    try {
      const {minimum,opened,storage}=levelVersion(files['level.dat']);
      summary.storage=storage;
      if (minimum) summary.engine=minimum;
      if (opened) summary.opened=opened;
    } catch {issue('level.dat','native.worldHeader');}
    if (summary.engine && versionNumber(summary.engine)>versionNumber(target.version))
      warnings.block({path:'level.dat',field:['MinimumCompatibleClientVersion'],code:'engine',
        message:msg('native.worldMinimum',{version:summary.engine,target:target.version})});
    else if (summary.opened && versionNumber(summary.opened)>versionNumber(target.version))
      warnings.add({path:'level.dat',field:['lastOpenedWithVersion'],code:'engine',
        message:msg('native.worldOpened',{version:summary.opened})});
  }
  const packs:PackIdentity[]=[];
  const embedded=new Map<string,{role:string;version?:string}>();
  for(const path of paths) {
    const folder=/^(behavior|resource)_packs\/[^/]+\/manifest\.json$/.exec(path);
    if (path!=='manifest.json' && !folder) continue;
    const role=folder?.[1];
    let doc;
    try {doc=json(files[path]);}
    catch (error) {warnings.capture(path,error,'manifest');continue;}
    const modules=Array.isArray(doc?.modules)?doc.modules:[];
    if (!modules.some((m:unknown)=>{
      const type=read(m,'type');
      return role==='behavior'?type==='data'||type==='script':type===(role?'resources':'world_template');
    })) {
      issue(path,'native.worldPackRole',['modules']);
      continue;
    }
    warnings.collect(path,inspectNative('manifest',doc,target));
    const pack=packIdentity(path,doc);
    packs.push(pack);
    if (role && pack.id) {
      embedded.set(pack.id,{role,version:pack.version});
      for (const [index,module] of modules.entries()) if (module?.type==='script' && typeof module.entry==='string' &&
          !Object.hasOwn(files,path.slice(0,-'manifest.json'.length)+module.entry))
        warnings.block({path,field:['modules',index,'entry'],code:'script',message:msg('errors.entry',{path:module.entry})});
    } else if (!role) {
      summary.version=pack.version;
      if (doc.header?.allow_random_seed===true) summary.randomSeed=true;
      summary.minimum=summary.engine;
      summary.engine=doc.header?.base_game_version==='*'?'*':packVersion(doc.header?.base_game_version);
      if (typeof doc.header?.lock_template_options!=='boolean')
        issue(path,'native.worldLock',['header','lock_template_options']);
      if (files[locales] || files[english]) {
        try {validateLanguageFiles(files,'',target,warnings);}
        catch(error) {warnings.capture(locales,error,'language');}
      }
      for(const key of ['name','description']) if (doc.header?.[key]==='pack.'+key) {
        try {
          if (!files[english] || !decoder.decode(files[english]).split(/\r?\n/).some(line=>line.startsWith('pack.'+key+'=')))
            issue(path,'native.worldTexts',['header',key],true);
        } catch(error) {warnings.capture(english,error,'language');}
      }
    }
    if (folder && path.split('/')[1].length>10) issue(path,'native.worldFolder',[],true);
  }
  summary.embedded=embedded.size;
  if (summary.randomSeed) {
    if (paths.some(p=>/^db\//i.test(p))) issue('manifest.json','native.worldSeedConflict',['header','allow_random_seed']);
  } else {
    const current=Buffer.from(files['db/CURRENT']??[]).toString('ascii').trim();
    if (!/^MANIFEST-[0-9]+$/.test(current) || !files['db/'+current]?.length ||
        !paths.some(p=>/^db\/[0-9]+\.(?:log|ldb|sst)$/.test(p))) issue('db/CURRENT','native.worldDatabase');
  }
  for (const item of packLinks(packs)) {
    if (item.level==='error') warnings.block(item);
    else warnings.add(item);
  }
  for (const role of ['behavior','resource']) {
    const path='world_'+role+'_packs.json';
    if (!files[path]) continue;
    let list;
    try {list=json(files[path]);} catch (error) {warnings.capture(path,error);continue;}
    if (!Array.isArray(list)) {issue(path,'native.worldList');continue;}
    const seen=new Set<string>();
    for(const [index,ref] of list.entries()) {
      const version=packVersion(ref?.version);
      if (!validUUID(ref?.pack_id) || !version) {issue(path,'native.worldList',[index]);continue;}
      const id=ref.pack_id.toLowerCase();
      const local=embedded.get(id);
      if (seen.has(id) || local && local.role!==role) issue(path,'native.worldList',[index,'pack_id']);
      else if (!local) warnings.add({path,field:[index,'pack_id'],code:'world',message:msg('native.packExternal',{id,version})});
      else if (version!==local.version) issue(path,'native.worldVersion',[index,'version']);
      seen.add(id);
    }
  }
  return summary;
}
