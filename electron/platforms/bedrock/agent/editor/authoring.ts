import {particleFields,entityFields} from '../../../../agent/resourceFields';
import {modes} from '../../../../worldgen/terrain';
import {zh} from '../../../../i18n/agent';
import {templateScope} from '../../../../application/itemTargets';
import {contentChanges,originalChanges} from '../../assets';
import type {OriginalKind} from '../../native/original';
import {jsonUpload} from '../../../../agent/local/text';
import {createContent,pretty,validStem,validTableStem,type CreateInput} from '../../bedrock';
import {presets as mobs,spawnDocument,effectDocument,effectMaterials} from '../../entities/schema';
import {projectFile} from '../../../../files';
import {readDisk} from '../../editor/disk';
import {languageChanges} from '../../localization';
import {languageSide,languageScope,texts,validLocale,validKey,validTranslation,type LanguagePack,type LanguageAction} from '../../languages';
import {presets as recipes} from '../../recipes/presets';
import {projectPath} from '../../../../agent/content';
import {blockInput,editBlock} from './block';
import {checkJavaProfiles,feedbackFault} from './diagnostics';
import {check,object,safeKey,type Dict} from '../../../../agent/core/data';
import type {Tool} from '../../../../agent/core/protocol';
import {choice,shape,str,int} from '../../../../agent/core/schema';
import {readStructure} from '../../native/structure';
import {planOverride} from '../../native/subpackCopy';
import {batchToolsFor,type Batch,type Session,type View} from './batch';
import {logical} from './domains';
import {validateSource} from './validation';
import {nativeKinds,profile,isNative,featureTypes} from '../../native/registry';
import {resourceDecision} from '../../compatibility/resources';
import {bindingType,optionalBinding} from '../../native/presets';
import {identifiers} from '../../native/identifiers';
import type {Registry} from '../../references/graph';
import {library} from './library';

const contentTags=(zh['agent.contentTags']+' '+zh['agent.nativeTags']).split(' ');
const bpKinds=['block','recipe','loot','trade','entity','behaviorAnimation','behaviorController','spawnRules',
  ...nativeKinds.filter(k=>profile(k).pack==='bp')];
const rpKinds=['animation','controller','particle','model','clientEntity','attachable','renderController',
  ...nativeKinds.filter(k=>profile(k).pack==='rp')];

async function create(v:View,input:Dict,uploads:Session['uploads']):Promise<Batch> {
  const {catalog,project}=v;
  const kind=String(input.kind),id=String(input.id);
  if(input.source!==undefined && kind!=='function' && kind!=='structure')
    feedbackFault('bad_args','Use typed creation fields. For blocks use block, for items item_create. Raw JSON is read-only.');
  check(input.block===undefined||kind==='block'&&object(input.block)&&input.sourceUpload===undefined,'bad_args');
  const json=input.sourceUpload===undefined?undefined:jsonUpload(uploads,input.sourceUpload);
  check(!json || input.source===undefined && kind!=='structure' && kind!=='function','bad_args');
  let source=json?.source??input.source as string|undefined;
  check(source===undefined || source.trim().length>0,'bad_args');
  check(input.fileStem===undefined || source && !isNative(kind) && !input.name && !input.withClient && !input.withSpawn,'bad_args');
  check(input.particle===undefined||kind==='particle'&&!source&&object(input.particle),'bad_args');
  check(input.entity===undefined||kind==='entity'&&!source&&!input.effect&&input.entityPreset!=='effect'&&object(input.entity),'bad_args');
  if (['block','recipe','entity','particle','clientEntity','spawnRules'].includes(kind)
      && !json && project.namespace && !id.startsWith(project.namespace+':'))
    feedbackFault('bad_args',kind+' requires a game identifier. Use id "'+project.namespace+':<name>" in this project.');
  if(['model','attachable','renderController'].includes(kind)&&!source)
    feedbackFault('bad_args',kind+' requires an original JSON attachment via sourceUpload. Use a relative file stem as id, without a namespace or extension.');
  check(!input.name || ['entity','block'].includes(kind),'bad_args');
  if(kind==='recipe'&&(input.binding!==undefined||source&&input.recipe!==undefined))
    feedbackFault('bad_args','Use recipe for a template or sourceUpload for an original recipe attachment. Omit binding.');
  check(!input.recipe || kind==='recipe','bad_args');
  check(!input.feature || kind==='feature' && !source,'bad_args');
  check(!input.binding || isNative(kind) && !source,'bad_args');
  check(input.processor===undefined || kind==='templatePool' && !source,'bad_args');
  check(!input.structureSize || kind==='structure' && !source,'bad_args');
  check(input.dimensionBounds===undefined || kind==='dimension' && source===undefined,'bad_args');
  const upload=uploads?.[Number(input.structureUpload)-1];
  if (input.structureUpload!==undefined) {
    check(kind==='structure' && source===undefined && input.binding===undefined &&
      input.structureSize===undefined && input.structureFrom===undefined,'bad_args');
    check(upload && 'nativeData' in upload && upload.kind==='structure','wrong_resource');
  }
  check(input.structureFrom===undefined || kind==='structure' && !source && !input.binding &&
    !input.structureSize && typeof input.structureFrom==='string' && projectPath(input.structureFrom),'bad_args');
  const reads=new Map<string,string>();
  check(input.migratePointLights===undefined || kind==='localLights' && !source && !input.binding,'bad_args');
  check(!(input.entityPreset || input.withClient || input.withSpawn) || kind==='entity','bad_args');
  check(!source || !input.recipe && !input.entityPreset,'bad_args');
  if(input.effect!==undefined||input.entityPreset==='effect'){
    check(kind==='entity'&&!source&&!input.withSpawn&&(!input.entityPreset||input.entityPreset==='effect'),'bad_args');
    const fx=object(input.effect)?input.effect:{};
    source=pretty(effectDocument(id,project.version,Number(fx.ticks??60),Number(fx.radius??4),String(fx.material??'cutout')));
    input={...input};delete input.entityPreset;
  }
  const portable=!!templateScope('common',kind)||kind==='animation'||kind==='model';
  const requested=portable||input.platform!==undefined
    ?v.creation.resolve(input.platform,kind,portable&&!!catalog.platforms&&!id.startsWith('minecraft:'))
    :undefined;
  const creationScope=requested==='bedrock'?undefined:requested;
  if(creationScope)checkJavaProfiles(catalog);
  check(input.generator===undefined||kind==='dimension'&&!source,'bad_args');
  let path:string,changes:Batch['changes'],expected:string|undefined;
  if (isNative(kind)) {
    const info=profile(kind);
    if (['description','preset','structure'].includes(info.id) || kind==='aimCategories' && !source)
      check(json || !project.namespace || id.startsWith(project.namespace+':') ||
        kind==='feature' && validStem(id) || ['biome','clientBiome','dimension'].includes(kind) && id.startsWith('minecraft:'),'bad_args');
    const config:CreateInput={kind,id,name:'',language:'js',source,feature:input.feature as CreateInput['feature'],
      binding:input.binding as string|undefined,processor:input.processor as string|undefined,
      generator:input.generator as CreateInput['generator'],creationScope,
      dimensionBounds:input.dimensionBounds as CreateInput['dimensionBounds']};
    async function resolveBinding(value:string,type:Registry|undefined) {
      const path=library(catalog)?.resolve(value);
      if (!path || path===value) return value; // An explicit game identifier.
      const entry=catalog.objects.find(e=>e.path===path);
      check(type && entry && !entry.issue,'wrong_resource');
      const ids=identifiers(catalog,entry,type);
      check(ids.length===1,'wrong_resource');
      // The lightweight texture/audio index can omit binary hashes.
      reads.set(entry.path,entry.hash??(await readDisk(await projectFile(project.path,path))).hash);
      return ids[0];
    }
    if (config.binding) config.binding=await resolveBinding(config.binding,bindingType(kind,config.feature)??optionalBinding(kind,config.feature));
    if (config.processor) config.processor=await resolveBinding(config.processor,'processorList');
    if (input.migratePointLights===true) {
      const old=catalog.objects.find(e=>e.kind==='pointLights');
      check(old?.hash,'not_found');
      config.migratePointLights=old.hash;
      reads.set(old.path,old.hash);
    }
    if (kind==='structure') {
      config.source=undefined;
      config.structureData=upload && 'nativeData' in upload ? upload.nativeData : source;
      config.structureSize=input.structureSize as CreateInput['structureSize'];
      if (typeof input.structureFrom==='string') {
        const row=catalog.objects.find(e=>e.path===input.structureFrom && e.kind==='structure');
        check(row?.hash,'not_found');
        config.structureFrom={path:row.path,hash:row.hash};
        reads.set(row.path,row.hash);
      }
    }
    const planned=await contentChanges(project,config,catalog,true);
    path=planned.relative;
    changes=planned.changes;
    if (!info.file && kind!=='dialogue') expected=id;
  } else if (source && !input.withClient && !input.withSpawn && !input.name) {
    const byPath=['model','attachable','renderController','trade','loot'].includes(kind);
    let stem:string;
    if (byPath) {
      if(!validTableStem(id)||!projectPath(id))
        feedbackFault('bad_args',kind+' id is a relative file stem, not a namespaced game ID. Use a lowercase stem such as "sample" without an extension. Keep the identifier inside the attachment.');
      stem=kind==='model'?'entity/'+id+'.geo':id;
      if(input.fileStem!==undefined&&input.fileStem!==stem)
        feedbackFault('bad_args','Omit fileStem for '+kind+'. Its location is derived from id.');
    } else if (kind==='spawnRules'||kind==='clientEntity') stem=id.replace(':','_');
    else if (json) stem=json.name.replace(/\.json$/i,'').toLowerCase();
    else {
      const path=createContent({kind:kind as CreateInput['kind'],id,name:'',language:'js'},project).path;
      stem=path.slice(path.indexOf('/')+1,-5);
    }
    const plan=await originalChanges(project,{kind:kind as OriginalKind,source,stem:String(input.fileStem??stem)},catalog);
    path=plan.relative;
    changes=plan.changes;
    if (!byPath) {
      check(plan.info.names.includes(id),'bad_args');
      if (plan.info.names.length===1) expected=id;
    }
  } else {
    check(!['model','attachable','renderController'].includes(kind) && (!source || kind==='entity'),'bad_args');
    const part=kind==='clientEntity'?'client':kind==='spawnRules'?'spawn':undefined;
    const config:CreateInput={kind:part?'entity':kind as CreateInput['kind'],id,name:String(input.name??''),language:'js',
      entityPreset:input.entityPreset as CreateInput['entityPreset'],recipe:input.recipe as CreateInput['recipe'],
      // The assistant saves immediately and must pass complete recipe validation.
      // The interactive editor still starts with its separate blank draft.
      recipeExample:kind==='recipe',withClient:!!input.withClient};
    if(object(input.entity)){
      if(input.entity.attackDamage!==undefined){
        config.entityPreset??='hostile';
        check(config.entityPreset==='neutral'||config.entityPreset==='hostile','bad_args');
      }
      config.entityPreset??='friendly';
      config.entity=input.entity;
      if(input.withClient===undefined&&requested!=='java'&&catalog.roots.rp!==undefined)config.withClient=true;
    }
    if(object(input.particle)){
      const {texture,color,lifetime}=input.particle;
      check(color===undefined||typeof color==='string'&&/^#[0-9a-f]{6}$/i.test(color),'bad_args');
      config.particle={color:color as string|undefined,lifetime:lifetime as number|undefined};
      if(typeof texture==='string'){
        const path=library(catalog)?.resolve(texture);
        const file=catalog.objects.find(e=>e.kind==='texture'&&e.path===path);
        check(file&&path&&catalog.roots.rp!==undefined&&path.startsWith(catalog.roots.rp+'textures/')&&path.endsWith('.png'),'wrong_resource');
        reads.set(path,file.hash??(await readDisk(await projectFile(project.path,path))).hash);
        config.particle.texture=path.slice(catalog.roots.rp.length,-4);
      }
    }
    if (part) {
      config.entityPart=part;
      const parent=catalog.objects.find(e=>e.kind==='entity'&&e.id===id);
      check(parent?.hash && !v.open.documents.some(d=>d.path===parent.path && (d.dirty||d.locked)),'not_ready');
      config.parentHash=parent.hash;
      if (source) config.entityFiles={[part]:source};
    } else {
      if (input.withSpawn) config.entityFiles={spawn:pretty(spawnDocument(id))};
      if (source && kind==='entity') config.source=source;
    }
    const planned=await contentChanges(project,config,catalog,true);
    path=planned.relative;
    changes=planned.changes;
    if (!['trade','loot'].includes(kind)) expected=id;
  }
  const resource=logical(path,catalog.roots);
  check(resource && projectPath(path),'denied');
  const file=await projectFile(project.path,path,'plan');
  const main=changes.find(c=>c.file===file);
  check(main?.data && main.hash===null,'conflict');
  if(object(input.block))main.data=Buffer.from(editBlock(path,main.data.toString('utf8'),input.block,catalog));
  const summary=await validateSource(v,path,kind==='structure'?readStructure(main.data).text:main.data.toString('utf8'),
    true,expected,creationScope,changes);
  if (json) summary.sourceUpload={id:input.sourceUpload!,name:json.name};
  if (typeof input.structureFrom==='string') summary.structureFrom=input.structureFrom;
  if (upload) summary.structureUpload={id:input.structureUpload,name:upload.name};
  if(requested)summary.platform=requested;
  return {path,resource,changes,summary,reads,creationScope};
}

async function translate(s:Session,v:View,input:Dict):Promise<Batch> {
  const {catalog,project}=v;
  const pack=(input.pack as LanguagePack|undefined)??languageSide(catalog.roots);
  const scope=languageScope(catalog,pack);
  check(scope,'wrong_resource');
  const prefix=texts(scope.roots),side=pack.toUpperCase()+'/texts/';
  if (input.action) {
    check(input.cells===undefined,'bad_args');
    const {review,changes}=await s.service.planLanguageSync(s.session.id,catalog,pack,input.action as LanguageAction);
    return {changes,path:prefix+'languages.json',resource:side+'languages.json',summary:{
      kind:'languageSync',pack,action:review.action,locales:review.locales,stamp:review.stamp,
      available:review.available??null,remove:review.files.some(row=>row.operation==='remove'),verified:true}};
  }
  check(Array.isArray(input.cells),'bad_args');
  const cells=input.cells as {locale:string;key:string;value:string}[];
  const locales=[...new Set(cells.map(c=>c.locale))];
  const names=new Set<string>();
  for (const {locale,key,value} of cells) {
    check(validLocale(locale) && validKey(key) && safeKey(key) && validTranslation(value) &&
      !names.has(locale+'='+key),'bad_args');
    names.add(locale+'='+key);
  }
  const changes=await languageChanges(project.path,catalog,{pack,hashes:scope.languages.hashes,locales,cells},true);
  const file=locales[0]+'.lang';
  return {changes,path:prefix+file,resource:side+file,summary:{kind:'translation',pack,locales,cells:cells.length}};
}

export function authoringTools(s:Session):Tool[] {
  const {roots}=s;
  const kinds=[...(roots.bp!==undefined?bpKinds:[]),...(roots.rp!==undefined?rpKinds:[])]
    .filter(k=>!isNative(k) || resourceDecision(s.session.project,k).allowed);
  return [
    ...(s.session.project.generatedPacks||roots.rp===undefined?[]:batchToolsFor(s,'subpack_copy',shape({
      source:str(256,'Exact saved project path of one base RP JSON, PNG or TGA.'),folder:str(100,'Registered RP subpack folder_name.')
    }),'Copy a saved RP resource to the same relative path in one declared subpack. No overwrites. Register the folder using document_edit with subpackEdit on the RP manifest first.',
    zh['agent.subpackTags'].split(' '),async(v,args)=>{
      const source=String(args.source),folder=String(args.folder);
      check(projectPath(source),'denied');
      const plan=await planOverride(v.project,v.catalog,source,folder);
      return {...plan,summary:{kind:'subpackOverride',source,folder,verified:true}};
    },'subpack_copy_preview')),
    ...batchToolsFor(s,'content_create',shape({
      platform:s.port.creation.field(),
      kind:choice(...kinds),id:str(180,'Use namespace:id for entities, blocks, recipes, particles, features, biomes, Jigsaw, structure, camera and aim presets. For model, attachable, renderController or supplied loot/trade JSON use a bare file stem. Use full motion identifiers and extensionless paths for functions, dialogue and UI files.'),
      feature:choice(...featureTypes),
      generator:choice(...modes),
      dimensionBounds:{type:'array',minItems:2,maxItems:2,items:int(-512,512),description:'Overworld or custom ID (1.26.50+, optional binding to a biome) accept [min,maxExclusive] multiples of 16. Omit with source, Nether or End. Generated void chunks persist.'},
      structureSize:{type:'array',minItems:3,maxItems:3,items:int(1,64),description:'New structure [X,Y,Z] up to 65536 cells. Floor block via binding. Omit with source.'},
      structureFrom:str(256,'Copy an existing saved, indexed BP structure with all its binary tags. Exact project path. Use instead of binding, structureSize and source.'),
      structureUpload:{...int(1,4),description:'Import a numbered .mcstructure attachment byte-for-byte. Omit binding, structureSize, structureFrom and source.'},
      migratePointLights:{type:'boolean',description:'For localLights only. Convert the saved legacy pointLights table, leaving the old file intact. Omit source and binding.'},
      processor:str(220,'Processor list resourceId or identifier for a templatePool. Required on 1.21.60 and 1.21.80. Omit with source.'),
      binding:str(220,'ResourceId, virtual path or game identifier for featureRule and child features, structureSet → jigsaw → templatePool → structure, tick → function, aimPreset → aimCategories name, craftingCatalog → item, blockCatalog → block, flipbook or textureList → texture, uiDefs → uiScreen, soundDefinitions → audio, musicDefinitions or soundEvents → sound. Optional ore block, replaced biome, client fog. Omit with source.'),
      particle:particleFields,entity:entityFields,block:blockInput,name:str(120,'Optional block or entity display name.'),recipe:choice(...recipes),entityPreset:choice(...mobs),
      effect:{...shape({ticks:int(1,12000),radius:int(1,64),material:choice(...effectMaterials)},[]),
        description:'Entity display only. Lifetime (60 ticks), culling radius (4 blocks), material. Bind model + texture via artwork_import.'},
      withClient:{type:'boolean'},withSpawn:{type:'boolean'},
      sourceUpload:{...int(1,4),description:'Original JSON attachment number instead of source. Preserve its identifier, native format and text. No generated assets unless requesting entity companions.'},
      fileStem:str(210,'Optional stem under the resource directory for original motions, particles, entities, spawn rules, recipes or blocks. For models, attachables, render controllers and tables use id as the stem. Omit .json and the pack prefix.'),
      source:str(524288,'Only MCFunction text or base64 .mcstructure. Raw JSON is not accepted.')
    },['kind','id']),'Create a ModLattice resource. Omit platform to inherit defaultScope for blocks, entities, recipes, trades, loot, biomes, dimensions and particles, including user attachments. For custom dimensions use generator and refine with worldgen_edit. Pass matching particle, entity or block fields directly. Particle texture defaults to a generated sprite. Use virtualFolder for placement. Use item_create for items and script_create for scripts.',contentTags,(v,input)=>create(v,input,s.uploads),'content_preview'),
    ...batchToolsFor(s,'translation_edit',shape({
      ...(!s.session.project.generatedPacks&&{pack:choice('bp','rp')}),action:choice('sync','undoSync','redoSync'),
      cells:{type:'array',minItems:1,maxItems:1024,items:shape({locale:str(6),key:str(180),value:str(600)})}
    },[]),'Provide cells to edit actual .lang keys, e.g. tile.lab:ice.name. Alternatively use action=sync to register unlisted files and en_US and add empty missing .lang files. undoSync and redoSync revert only this session’s unchanged sync. Preview first.', zh['agent.translationTags'].split(' '),(v,input)=>translate(s,v,input),'translation_preview')
  ];
}
