import { pixelOperations } from './pixels';
import type { Desktop } from '../../../api';
import { isDeepStrictEqual } from 'node:util';
import { documentJson, isMotion } from '../bedrock';
import { readBiomeAsset, saveBiomeAsset } from '../biomeAssets';
import { buildCatalog } from '../catalog';
import { creationFolder } from '../assets';
import { commit, conflict, type Change } from '../../../changes';
import { nativeKind } from '../compatibility/inspect';
import { validateScriptEdit, validateScripts, scriptImports } from '../compatibility/scripts';
import { targetContext } from '../compatibility/target';
import { validateDocument } from '../compatibility/write';
import { digest, encodeText, projectFile, writeDisk } from '../../../files';
import { readDisk, structureChange } from './disk';
import { failure } from '../../../i18n';
import { validateSave } from '../loot/validate';
import { biomeSource } from '../native/biomeDocument';
import { validateFunction } from '../native/commands';
import { languageCatalog } from '../native/languageFiles';
import { structurePath } from '../native/structureView';
import { subpackLocation } from '../native/subpacks';
import { sourceKind } from '../references/scan';
import { read as readValue } from '../../../serialization/values';
import type { EditorContext } from './editorContext';
import { ownsRead } from '../../../hosts/application/writes';

type Operations=Pick<Desktop,'readDocument'|'readPixels'|'savePixels'|'scriptImports'|'saveScripts'|'saveDocument'>;

export function savedScriptScopes(owner:EditorContext['owner'],bp?:string){
  const result=new Map<string,string>();
  if(!owner||owner.platform.id!=='bedrock')return result;
  const snapshot=owner.store.snapshot;
  for(const [path,location] of owner.locations()){
    if(!/\.[jt]s$/i.test(path)||bp!==undefined&&!path.startsWith(bp))continue;
    const record=snapshot.content.get(location.owner)??snapshot.assets.get(location.owner);
    if(record?.kind!=='script')continue;
    const scope=record.properties.scope;
    result.set(bp===undefined?path:'/pack/'+path.slice(bp.length),scope==='java'||scope==='common'?scope:'bedrock');
  }
  return result;
}

export function documentOperations(context:EditorContext):Operations {
  const {root,project,requireWorkbench,serialized,invalidate,companionFiles}=context;
  return {
    ...pixelOperations(context),
    async readDocument(id, relative) {
      const native=context.owner;
      const nested = native && ownsRead(native);
      if((!native||native.platform.workbench)&&biomeSource(relative)){
        const biome = async()=>{
          const info=await project(id);
          return (await readBiomeAsset(info,await context.references.catalog(info),relative)).file;
        };
        return nested ? biome() : serialized(biome);
      }
      const read = async () => {
        const owner = native;
        const disk = await readDisk(await projectFile(root(id), relative));
        root(id);
        if (owner && (context.owner !== owner || owner.hash(relative) !== disk.hash)) throw conflict();
        return disk;
      };
      // An authorized group update may replace several projected files
      // before publishing their new hash table to readers.
      return native && !nested ? serialized(read) : read();
    },
    scriptImports: async(id,text)=>{requireWorkbench(id);return scriptImports(text);},
    // A manifest repair and its open script drafts form a single native write.
    // This endpoint cannot create files, edit RP files or skip baseline checks.
    saveScripts:(id,rows)=>serialized(async()=>{
      const info=await project(id);
      await context.references.sync(info);
      const {bp,world}=context.references.roots;
      if(bp===undefined||world||!Array.isArray(rows)||rows.length<2)throw conflict();
      const path=bp+'manifest.json', sources=new Map<string,string>(), seen=new Set<string>();
      const changes:Change[]=[];
      for(const row of rows){
        if(typeof row?.path!=='string'||!row.path.startsWith(bp)||typeof row.content!=='string'||
          typeof row.hash!=='string'||!/^[a-f0-9]{64}$/.test(row.hash))throw conflict();
        const local=row.path.slice(bp.length);
        if(row.path!==path&&!/^scripts\/(?:[^/]+\/)*[^/]+\.[jt]s$/i.test(local))throw conflict();
        const file=await projectFile(info.path,row.path);
        if(seen.has(file.toLowerCase()))throw conflict();
        seen.add(file.toLowerCase());
        if((await readDisk(file)).hash!==row.hash)throw failure('errors.file',{path:row.path,reason:failure('documents.changed').detail});
        if(row.path!==path)sources.set(local,row.content);
        changes.push({file,hash:row.hash,data:encodeText(row.path,row.content)});
      }
      const manifest=rows.find(row=>row.path===path);
      if(!manifest||!sources.size)throw conflict();
      const value=documentJson(path,manifest.content);
      validateDocument('manifest',value,info,undefined,undefined,'manifest.json');
      context.references.guard(context.references.parse(path,manifest.content,value));
      const main=context.references.entries.some(e=>!e.folder&&/^scripts\/main\.[jt]s$/.test(e.path.slice(bp.length))&&e.path.startsWith(bp));
      await validateScripts(info,manifest.content,sources,main,undefined,savedScriptScopes(context.owner,bp));
      await commit(changes,()=>context.references.verify(info));
      invalidate();
      return changes.map(c=>({hash:digest(c.data!),bytes:c.data!.length}));
    }),
    saveDocument: (id, relative, text, hash, scope = false) => serialized(async () => {
      const native=context.owner;
      const reviewed = typeof scope==='object' && scope ? scope : undefined;
      if (typeof scope!=='boolean' && !Array.isArray(reviewed?.files)) throw conflict();
      if(native&&!native.platform.workbench){
        const info=await project(id,false);
        if(reviewed||hash===null||!native.locations().has(relative))throw failure('errors.targetUnsupported');
        const result=await writeDisk(await projectFile(info.path,relative),encodeText(relative,text),hash);
        if(result.status==='saved')invalidate(relative);
        return result;
      }
      const structure=typeof relative==='string' && structurePath(relative);
      if (structure && (hash===null || reviewed || typeof text!=='string' || Buffer.byteLength(text)>4*1024*1024))
        throw failure('native.lockedNBT');
      if (hash !== null && (typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash))) throw failure('errors.baseline');
      const info = await project(id);
      if(biomeSource(relative)){
        const result=await saveBiomeAsset(info,await context.references.catalog(info),context.references,relative,text,hash);
        if(result.status==='saved')invalidate();
        return result;
      }
      if(info.metadataHash&&/(^|\/)biomes\/.*\.json$/i.test(relative)){
        const cat=await context.references.catalog(info);
        if(cat.objects.some(o=>o.path===relative&&o.biomeAsset?.hash))throw conflict();
      }
      const file = await projectFile(info.path, relative, hash === null);
      if (structure) {
        await context.references.sync(info,undefined,true,context.watching);
        const {roots}=context.references;
        if (hash===null || roots.world || sourceKind(relative,roots)!=='structure') throw failure('native.lockedNBT');
        if (context.references.hash(relative)!==hash) return {status:'changed'};
        const view=documentJson(relative,text);
        const bytes=await structureChange(file,hash,view,{target:info,source:context.references.graph});
        if (!bytes) return {status:'changed'};
        validateDocument('structure',view,info,undefined,undefined,relative);
        context.references.guard(context.references.parse(relative,text,view));
        const result=await writeDisk(file,bytes,hash);
        if (result.status==='saved') invalidate(relative);
        return result;
      }
      const source=text;
      let data = encodeText(relative, text);
      let resolved:Awaited<ReturnType<typeof context.bindings.resolvePaths>>|undefined;
      // A loose native directory without a declared target remains a general source editor.
      const validate = targetContext(info).known || !!info.metadataHash;
      if (reviewed || /\.(json|mcfunction)$/i.test(relative) || validate && /\.[jt]s$/i.test(relative) && text.includes('@minecraft/')) {
        await context.references.sync(info,undefined,true,context.watching && hash!==null);
        const {roots,entries:list} = context.references;
        if(native&&!roots.world&&/\.json$/i.test(relative)&&text.includes('/textures/')&&
          ['item','block'].includes(sourceKind(relative,roots)??'')){
          if(hash!==null&&context.references.hash(relative)!==hash)return {status:'changed'};
          resolved=await context.bindings.resolvePaths(native.vfs,info,context.references,relative,text);
          if(resolved.text!==text){
            if(reviewed||scope===true)throw conflict();
            text=resolved.text;
            data=encodeText(relative,text);
          }
        }
        if (reviewed && (roots.world || sourceKind(relative,roots)!=='item')) throw conflict();
        const prefix = [roots.bp,roots.rp,roots.world ? '' : undefined].find(p=>p!==undefined && relative.startsWith(p));
        const variant=subpackLocation(relative,roots);
        if (variant?.unsafe) throw failure('native.subpackUnsafe',{file:relative});
        const effective=variant?.relative??relative.slice(prefix?.length??0);
        const kind = prefix === undefined ? undefined : nativeKind(effective,prefix === roots.bp);
        const script = prefix !== undefined && prefix===roots.bp && /^scripts\/.*\.[jt]s$/i.test(relative.slice(prefix.length));
        const locales=prefix!==undefined && !roots.world && effective==='texts/languages.json';
        if (validate && (kind || script || locales)) {
          // A stale editor must report a conflict even when its old draft is now incompatible.
          if (hash !== null && (await readDisk(file).catch(()=>undefined))?.hash !== hash) return {status:'changed'};
          if (locales && !languageCatalog(documentJson(relative,text))) throw failure('errors.languageList');
          if (script) await validateScriptEdit(info,prefix!,relative.slice(prefix!.length),text,savedScriptScopes(native,prefix));
        }
        if (validate && kind==='function') {
          const engine=readValue(context.references.native(prefix+'manifest.json')?.value,'header','min_engine_version');
          validateFunction(text,info,Array.isArray(engine)?engine.join('.'):typeof engine==='string'?engine:undefined);
        } else if (validate && kind) {
          if (kind==='loot') await validateSave(info,relative,text);
          const ids = kind==='recipe' ? new Set((await buildCatalog(info,list,undefined,context.references)).objects.flatMap(o =>
            o.kind==='recipe' && o.id && o.path!==relative ? [o.id] : [])) : undefined;
          const value = documentJson(relative,text);
          if (isMotion(kind) && kind !== 'animation' && !variant) {
            const catalog = await buildCatalog(info,list,undefined,context.references);
            const used = new Set(catalog.objects.flatMap(e => e.kind === kind && e.path !== relative ? e.controllers ?? e.animations ?? [] : []));
            for (const key of Object.keys(value?.animation_controllers ?? value?.animations ?? {}))
              if (used.has(key)) throw failure('errors.duplicateId',{id:key});
            validateDocument(kind,value,info,ids,catalog.behaviorEngine);
          } else validateDocument(kind,value,info,ids,undefined,effective,context.references.graph);
        }
        if (!roots.world && /\.(json|mcfunction)$/i.test(relative) && sourceKind(relative,roots)) {
          const next = context.references.parse(relative,text);
          if (hash!==null && context.references.hash(relative)!==hash) return {status:'changed'};
          if (next.issue && !validate && !reviewed) {
            const result = await writeDisk(file,data,hash);
            if (result.status==='saved') invalidate(relative);
            return result;
          }
          const dropsDefinition = context.references.guard(next);
          if (reviewed && next.kind!=='item') throw conflict();
          const plan = await context.bindings.plan(info,context.references,new Set([relative]),next,false,
            {icon:reviewed?.icon,pending:resolved?.pending});
          if (reviewed && !isDeepStrictEqual(reviewed.files,companionFiles(info,plan.changes))) throw conflict();
          if (reviewed?.placement) {
            const {virtualFolder,treeHash,nextTreeHash}=reviewed.placement;
            const catalog=await context.references.catalog(info);
            if (hash!==null || treeHash!==catalog.treeHash) throw conflict();
            const {change}=await creationFolder(info,catalog,relative,'item',virtualFolder);
            if ((change?.data?digest(change.data):treeHash)!==nextTreeHash) throw conflict();
            if (change) plan.changes.push(change);
          }
          if(reviewed?.creationScope){
            if(!native||hash!==null||next.kind!=='item'||!['common','java'].includes(reviewed.creationScope))throw conflict();
            await context.references.verify(info);
            await native.submit([...plan.changes,{file,hash,data}],undefined,[relative],reviewed.creationScope);
            plan.done();
            invalidate();
            return {status:'saved',hash:digest(data),bytes:data.length};
          }
          if (plan.changes.length) {
            if (scope===true) throw conflict();
            await commit([...plan.changes,{file,hash,data}],()=>context.references.verify(info));
            plan.done();
            invalidate();
            return {status:'saved',hash:digest(data),bytes:data.length,...(source!==text?{content:text}:{})};
          }
          if (dropsDefinition) await context.references.verify(info);
        }
      }
      const result = await writeDisk(file,data,hash);
      if (result.status==='saved') invalidate(relative);
      if(result.status==='saved'&&source!==text)return {...result,content:text};
      return result;
    }),
  };
}
