import { entries, finite, isFiniteNumber, read as readField } from '../../../serialization/values';
import { checkVersion, versionNumber, type Context } from '../compatibility/target';
import { msg } from '../../../i18n';
import { Check, id, list, namespaced, obj, word } from './check';
import { checkFeature } from './featureChecks';
import {functionIssues,commandMessage} from './commands';
import { checkCamera } from './cameraChecks';
import { checkShape } from './voxel';
import {checkBlockEntry,checkBlockSounds} from '../blocks/catalog';
import { checkInterface } from './interface';
import { checkBiome, checkDimension, checkJigsaw } from './worldChecks';
import { featureKeys, pointLightsRemoved, profile, rootKey, structureFolder, type NativeKind } from './registry';
import { nativeLinks } from './links';
import { checkRendering,checkTextureSet } from './renderChecks';
import {validLocale} from '../languages';
import {sampleKeys} from '../compatibility/catalogKeys';
import {multiIssue,stateIssues} from './blockDescriptor';
import {blockStates,type StateSource} from '../compatibility/blockStates';
import { vanillaDecision } from '../compatibility/vanilla';

function checkReferences(c:Check,kind:NativeKind,doc:unknown,path:string,source?:StateSource) {
  const seen=new Set<string>();
  for (const link of nativeLinks(kind,doc,path)) {
    const vanilla=link.id.startsWith('minecraft:') || (link.type==='block' || link.type==='biome' &&
      link.field.includes('minecraft:replace_biomes')) && !link.id.includes(':');
    if (link.type==='block' && (link.states!==undefined || link.multi)) {
      const defs=blockStates(c.target,link.id,source);
      const issue=link.multi && multiIssue(link.id,link.multi,defs);
      if (issue) c.add(link.field,issue);
      const path=[...link.field.slice(0,-1),'states'];
      if (link.states!==undefined) for (const issue of stateIssues(link.id,link.states,defs,vanilla)) {
        c.add(issue.key===undefined?path:[...path,issue.key],issue.message,issue.warning,issue.warning?'unverified':'native');
      }
    }
    if (link.companion || !vanilla) continue;
    const type=link.type==='stack'?'item':link.type;
    if (type!=='biome' && type!=='camera' && type!=='block' && type!=='item' && type!=='entity') continue;
    const key=type+' '+link.id;
    if (seen.has(key)) continue;
    seen.add(key);
    const result=vanillaDecision(c.target,link.id,type);
    // NBT may contain upgradeable historical names and block state versions.
    const historical=kind==='structure' && !readField(doc,'layout');
    if (result.reason && (!historical || result.status!=='unknown'))
      c.add(link.field,result.reason,historical || result.allowed || result.status==='unknown',
        result.status==='unknown'?'unverified':result.status==='experimental'?'experiment':'vanilla');
  }
}

const pathName=(v:unknown):v is string=>word(v) && id(v) && !v.startsWith('/') && v.split('/').every(k=>k && k!=='.' && k!=='..');

function catalogs(c:Check,kind:NativeKind,doc:unknown) {
  if (profile(kind).family==='interface') checkInterface(c,kind,doc);
  else if (kind==='blockCatalog') {
    if (!obj(doc)) return c.add([],msg('errors.jsonObject'));
    for (const [key,v] of Object.entries(doc)) {
      if (key==='format_version') continue;
      if (!id(key) || !obj(v)) c.add([key],msg('errors.jsonObject'));
      else checkBlockEntry(c,key,v);
    }
  } else if (kind==='textureList') {
    if (versionNumber(c.target.version)<versionNumber('1.21.130')) c.add([],msg('native.textureVersion'),true,'unverified');
    c.array([],doc,true).forEach((v,i)=>{
      if (!pathName(v) || !v.startsWith('textures/')) c.add([i],msg('native.path'));
    });
  } else if (kind==='tick') {
    c.array(['values'],readField(doc,'values'),true).forEach((v,i)=>{
      if (!pathName(v) || /\.mcfunction$/i.test(v)) c.add(['values',i],msg('native.path'));
    });
  } else if (kind==='flipbook') {
    c.array([],doc,true).forEach((v,i)=>{
      for (const k of ['flipbook_texture','atlas_tile']) c.require([i],k,readField(v,k),word);
      if (readField(v,'ticks_per_frame')!==undefined) c.range([i,'ticks_per_frame'],readField(v,'ticks_per_frame'),1,2147483647,true);
      if (readField(v,'frames')!==undefined) c.require([i],'frames',readField(v,'frames'),Array.isArray);
    });
  } else if (kind==='biomeCatalog') {
    c.require([],'biomes',readField(doc,'biomes'),obj);
    c.add([],msg('native.legacy'),true);
  } else if (kind==='languageNames') {
    const seen=new Set<string>(),stock=sampleKeys(c.target,'locale');
    c.array([],doc,true).forEach((row,i)=>{
      if (!Array.isArray(row) || row.length!==2 || !validLocale(row[0]) || !word(row[1]) || /[\0\r\n]/.test(row[1]))
        return c.add([i],msg('native.localePair'));
      const id=row[0];
      if (seen.has(id)) c.add([i,0],msg('errors.duplicateId',{id}));
      seen.add(id);
      if (stock.size && !stock.has(id)) c.add([i,0],msg('native.localeUnverified',{id}),true,'unverified');
    });
  } else if (kind==='musicDefinitions') {
    if (!obj(doc)) return c.add([],msg('errors.jsonObject'));
    for (const [key,row] of Object.entries(doc)) {
      if (!word(key) || !obj(row)) {c.add([key],msg('errors.jsonObject'));continue;}
      // MCT permits partial definitions. Keep unknown properties, but catch
      // malformed values and flag incomplete overrides separately.
      if (row.event_name===undefined) c.add([key],msg('native.musicEvent'),true,'unverified');
      else c.require([key],'event_name',row.event_name);
      for (const k of ['min_delay','max_delay']) if (row[k]!==undefined)
        c.require([key],k,row[k],Number.isFinite);
      const min=finite(row.min_delay), max=finite(row.max_delay);
      if (min!==undefined && min<0 || max!==undefined && max<0 || min!==undefined && max!==undefined && min>max)
        c.add([key],msg('native.musicDelay'),true,'unverified');
    }
  } else if (kind==='soundDefinitions') {
    c.require([],'sound_definitions',readField(doc,'sound_definitions'),obj);
    for (const [name,record] of entries(readField(doc,'sound_definitions'))) {
      const at=['sound_definitions',name,'sounds'];
      c.array(at,readField(record,'sounds'),true).forEach((v,i)=>{
        if (!word(v) && !word(readField(v,'name'))) c.add([...at,i],msg('native.missing',{field:'name'}));
      });
    }
  } else if (kind==='soundEvents') {
    if (!obj(doc)) return c.add([],msg('errors.jsonObject'));
    checkBlockSounds(c,doc);
    const root='individual_named_sounds',d=doc[root];
    if (d===undefined) return;
    c.require([root],'sounds',readField(d,'sounds'),obj);
    if (versionNumber(c.target.version)<versionNumber('1.21.50'))
      c.add([root],msg('native.namedSoundVersion'),true,'unverified');
    for (const [key,v] of entries(readField(d,'sounds'))) {
      if (!word(key) || !obj(v)) c.add([root,'sounds',key],msg('errors.jsonObject'));
      else c.require([root,'sounds',key],'sound',v.sound);
    }
  }
}

export function nativeFindings(kind:NativeKind,doc:unknown,ctx:Context,path?:string,source?:StateSource,engine?:string) {
  const c=new Check(ctx);
  // Retain the old file as an inert migration source. New tables are gated by resourceDecision.
  if (kind==='pointLights' && versionNumber(ctx.version)>=versionNumber(pointLightsRemoved))
    c.add([],msg('native.retiredLights'),true,'component-version');
  else c.gate([],'resource.'+kind);
  if (kind==='function') return c.findings;
  checkReferences(c,kind,doc,path??'',source);
  if (kind==='structure') {
    if (readField(doc,'layout') && readField(doc,'connectors','length')) c.gate(['connectors'],'resource.jigsaw');
    const palette=readField(doc,'palette');
    if (readField(doc,'format_version')!==1 || !Array.isArray(palette) || !Array.isArray(readField(doc,'size'))) c.add([],msg('native.badNBT'));
    else for (const [index,row] of palette.entries()) {
      const n=row?.version;
      const version=[n>>>24,n>>>16&255,n>>>8&255].join('.');
      if (versionNumber(version)>versionNumber(ctx.version)) {
        c.add(['palette',index,'version'],msg('native.nbtVersion',{version}),true,'component-version');
        break;
      }
    }
    return c.findings;
  }
  const info=profile(kind);
  if (kind==='jigsaw' && path && !('/'+path).includes('/'+structureFolder(ctx.version)+'/'))
    c.add([],msg('native.folder',{directory:structureFolder(ctx.version)}),false,'component-version');
  if (info.root || kind==='feature' || readField(doc,'format_version')!==undefined) {
    const raw=readField(doc,'format_version');
    const format=kind==='blockCatalog' && Array.isArray(raw) && raw.length===3 && raw.every(Number.isInteger)?raw.join('.'):
      kind==='dialogue' && typeof raw==='string' && /^\d+\.\d+$/.test(raw)?raw+'.0':raw;
    const bad=checkVersion(format,ctx.version);
    if (bad) c.add(['format_version'],bad,false,'format');
  }
  const root=rootKey(kind,doc);
  if (kind==='feature' && featureKeys(doc).length!==1) {
    c.add([],msg('native.single'));
    return c.findings;
  }
  if (!root) {
    catalogs(c,kind,doc);
    return c.findings;
  }
  const d=readField(doc,root);
  if (!obj(d)) {
    c.add([root],msg('native.missing',{field:root}));
    return c.findings;
  }
  const p=[root];
  if (info.id==='description') {
    const identifier=readField(d.description,'identifier');
    const at=[root,'description','identifier'];
    // All seven Features introductions allow bare feature names. The separate
    // feature_rule_description schema specifies namespace:rule_name.
    if (typeof identifier!=='string' || !id(identifier) || kind==='featureRule' && !namespaced(identifier) ||
        kind==='feature' && !namespaced(identifier) && !/^[a-z0-9_][a-z0-9_.-]*$/.test(identifier))
      c.add(at,msg('errors.identifierMissing'));
    else if ((kind==='feature'||kind==='featureRule') && path) {
      const name=path.split('/').at(-1)!.replace(/\.json$/i,'');
      if (identifier.split(':').at(-1)!==name) c.add(at,msg('native.filename',{name}));
    }
  }
  if (kind==='feature'||kind==='featureRule') checkFeature(c,root,d);
  else if (info.family==='structures') checkJigsaw(c,kind,root,d);
  else if (kind==='biome'||kind==='clientBiome') checkBiome(c,kind,root,d);
  else if (kind==='dimension') checkDimension(c,root,d);
  else if (kind==='voxelShape') checkShape(c,d);
  else if (info.source==='vibrant') checkRendering(c,kind,root,d,path);
  switch(kind) {
    case 'camera': case 'aimCategories': case 'aimPreset':
      checkCamera(c,kind,root,d);
      break;
    case 'dialogue': {
      const tags=new Set();
      function commands(parent:(string|number)[],key:string,items:unknown) {
        if (items===undefined) return;
        c.require(parent,key,items,v=>Array.isArray(v) && v.every(word));
        if (!Array.isArray(items)) return;
        items.forEach((line,index)=>{
          if (!word(line)) return;
          for(const d of functionIssues(line,ctx,engine)) {
            // Embedded commands may start with a slash. A function file has a different rule.
            if(d.code==='COMMAND_SLASH'||d.severity>2)continue;
            c.add([...parent,key,index],commandMessage(d),d.severity!==1);
          }
        });
      }
      c.array([root,'scenes'],d.scenes).forEach((scene,i)=>{
        const at=[root,'scenes',i],tag=readField(scene,'scene_tag');
        if (!word(tag)) c.add([...at,'scene_tag'],msg('errors.identifierMissing'));
        else if (tags.has(tag)) c.add([...at,'scene_tag'],msg('errors.duplicateId',{id:tag}));
        tags.add(tag);
        for (const k of ['on_open_commands','on_close_commands']) commands(at,k,readField(scene,k));
        if (readField(scene,'buttons')!==undefined) c.array([...at,'buttons'],readField(scene,'buttons'),true).forEach((b,j)=>{
          const row=[...at,'buttons',j];
          c.require(row,'name',readField(b,'name'),v=>word(v)||obj(v));
          commands(row,'commands',readField(b,'commands'));
        });
      });
      break;
    }
    case 'craftingCatalog':
      if (versionNumber(ctx.format)<versionNumber('1.21.60')) c.add(['format_version'],msg('compatibility.format',
        {name:root,required:'1.21.60',version:ctx.format??''}),false,'format');
      c.array([root,'categories'],d.categories).forEach((category,i)=>{
        const at=[root,'categories',i];
        c.require(at,'category_name',readField(category,'category_name'));
        c.array([...at,'groups'],readField(category,'groups')).forEach((group,j)=>{
          const row=[...at,'groups',j];
          c.array([...row,'items'],readField(group,'items'),true).forEach((v,k)=>{
            if (!id(v) && !obj(v)) c.add([...row,'items',k],msg('errors.identifierMissing'));
          });
        });
      });
      break;
    case 'culling':
      c.array([root,'rules'],d.rules,true).forEach((rule,i)=>{
        const at=[root,'rules',i];
        c.one([...at,'direction'],readField(rule,'direction'),['up','down','east','west','north','south']);
        if (readField(rule,'condition')!==undefined) {
          c.gate([...at,'condition'],'culling.condition',true);
          const conditions=['same_culling_layer','same_block','same_block_permutation'];
          if (ctx.version==='1.21.80') conditions.push('default');
          c.one([...at,'condition'],readField(rule,'condition'),conditions);
        }
        c.require(at,'geometry_part',readField(rule,'geometry_part'),obj);
      });
      break;
    case 'textureSet':
      checkTextureSet(c,root,d);
      break;
    case 'fog':
      if (d.distance!==undefined) c.require(p,'distance',d.distance,obj);
      if (obj(d.distance)) for (const [medium,row] of Object.entries<unknown>(d.distance)) {
        const at=[root,'distance',medium];
        if (readField(row,'render_distance_type')!==undefined) c.one([...at,'render_distance_type'],readField(row,'render_distance_type'),['fixed','render']);
        if (obj(row) && isFiniteNumber(row.fog_start) && isFiniteNumber(row.fog_end) && row.fog_start>row.fog_end)
          c.add([...at,'fog_start'],msg('native.order'));
      }
      break;
  }
  return c.findings;
}
