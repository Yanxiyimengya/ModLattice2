import {documentJson,patch} from '../../bedrock';
import {canUpgradeSnap,columnBounds,columnSections,featureFields,fieldValue,featureFormatUpgrade,editFeatureField,type FeatureChange} from '../../native/featureFields';
import {featureGroup} from '../../native/featureGroup';
import {weightedEntries} from '../../native/featurePlants';
import {geologyInfo} from '../../native/featureGeology';
import {partOptions} from '../../native/treeParts';
import {searchSweep,surfaceThreshold} from '../../native/featureSearch';
import {worldRule,editWorldRule,ruleActions,ruleGroups,ruleComparisons,ruleTests,type RuleChange} from '../../native/worldRule';
import {classifyNative,profile,rootKey,placementPasses,steps} from '../../native/registry';
import {hasRenderFields,renderFields,renderValue} from '../../native/renderFields';
import {localLightPlan,renderPlan,type RenderEdit,type LocalLightEdit} from '../../native/renderTrack';
import {dimensionTerrain,dimensionInfo,dimensionPlan,dimensionRoot,supportsClouds,supportsDimensions,type DimensionEdit} from '../../native/dimension';
import {context,type Target} from '../../compatibility/target';
import {directions,movementTypes,multiCapability,multiPlan,type MultiEdit} from '../../blocks/traits';
import {blockKey,multi,multiPart,stateSchema} from '../../blocks/state';
import {bindingPlan,currentBindings,shapeCapability,shapeSlots,type BindingEdit} from '../../blocks/shapes';
import {builtInShapes,voxelRoot,voxelInfo,voxelPlan,type BoxEdit} from '../../native/voxel';
import {canReplaceNether,replacementDimensions,replacementList,replacementPlan,replacementTargets,
  type ReplacementEdit} from '../../native/biomeReplacement';
import {blockFields,blockFaces,blockEventPlan,blockSoundPlan,catalogPlan,
  type CatalogEdit,type BlockSoundEdit,type EventEdit} from '../../blocks/catalog';
import {sampleKeys} from '../../compatibility/catalogKeys';
import {capability} from '../../compatibility/bedrock';
import {cubeChanges,geometry,geometryId,fullCube,rotatedDown} from '../../blocks/materials';
import {check,object,parse,type Dict} from '../../../../agent/core/data';
import {args,choice,int,shape,str} from '../../../../agent/core/schema';

// One bounded transport on document_edit. Each action has its own closed
// argument shape, exposed by document_inspect for the relevant resource.
const point={type:'array',minItems:3,maxItems:3,items:{type:'number',minimum:-30,maximum:30}} as const;
const offsetTriple={type:'array',minItems:3,maxItems:3,items:int(-2147483648,2147483647)} as const;
const featureNumber={type:'number',minimum:-3.4028234663852886e38,maximum:3.4028234663852886e38} as const;
const actions={
  renderField:shape({field:str(100),operation:choice('value','frame','removeFrame','clear'),time:str(80),
    number:{type:'number',minimum:-3.402823466e38,maximum:3.402823466e38},enabled:{type:'boolean'},color:str(9),
    upgrade:{type:'boolean'},replaceFrames:{type:'boolean'}},['field','operation']),
  localLight:shape({block:str(256),operation:choice('set','remove'),type:choice('point_light','static_light'),
    color:str(7)},['block','operation']),
  worldRule:shape({operation:choice(...ruleActions),index:int(0,65535),to:int(0,65535),id:str(255),
    group:choice(...ruleGroups),test:choice(...ruleTests),operator:choice(...ruleComparisons),value:str(256),
    pass:choice(...placementPasses),step:choice(...steps)},['operation']),
  featureField:shape({field:str(80),operation:choice('set','add','remove','clear','upgrade','move','addPart','removePart'),index:int(0,65535),
    replace:str(80),
    parent:{type:'array',minItems:0,maxItems:10,items:str(80)},numerator:int(0,2147483647),denominator:int(1,2147483647),
    to:int(0,65535),weight:{type:'number',minimum:0,maximum:3.402823466e38},
    min:offsetTriple,max:offsetTriple,
    number:featureNumber,enabled:{type:'boolean'},id:str(256),choice:str(80),expression:str(4096),
    range:{type:'array',minItems:2,maxItems:2,items:featureNumber},
    upgrade:{type:'boolean'}},['field','operation']),
  dimension:shape({bounds:{type:'array',items:int(-512,512),minItems:2,maxItems:2},
    resetHeight:{type:'boolean'},biome:str(256),resetBiome:{type:'boolean'},clouds:int(-512,512),
    removeClouds:{type:'boolean'},upgrade:{type:'boolean'}},[]),
  biomeReplacement:shape({operation:choice('add','set','remove'),index:int(0,65535),dimension:choice(...replacementDimensions),
    amount:{type:'number',minimum:0,maximum:1},noise_frequency_scale:{type:'number',minimum:0,maximum:100},
    targets:{type:'array',items:str(256),minItems:1,maxItems:256},upgrade:{type:'boolean'}},['operation']),
  cubeUV:shape({mode:choice('original','format'),inventory:{type:'boolean'},permutation:int(0,65535)},['mode']),
  blockCatalog:shape({id:str(256),operation:choice('set','clear'),field:choice(...blockFields),
    face:choice(...blockFaces),alias:str(256),enabled:{type:'boolean'},replace:{type:'boolean'}},['id','field','operation']),
  blockEvent:shape({group:str(256),operation:choice('set','silent','clear','inherit','detach'),
    event:str(256),sound:str(256),base:str(256)},['group','operation']),
  blockSound:shape({operation:choice('set','clear'),group:str(256),permutation:int(0,65535)},['operation']),
  voxelBox:shape({operation:choice('add','duplicate','set','remove'),index:int(0,31),min:point,max:point},['operation']),
  shapeBinding:shape({slot:choice(...shapeSlots),operation:choice('set','clear'),id:str(256),permutation:int(0,65535),
    replaceInline:{type:'boolean'}},['operation','slot']),
  multiBlock:shape({direction:choice(...directions,'remove'),parts:int(2,4),movement:choice(...movementTypes)},['direction'])
};
export const terrainInput=shape({action:choice(...Object.keys(actions)),
  valueJson:str(8192,'JSON arguments per document_inspect.terrain.schema.')});
export function terrainInfo(kind:string|undefined,doc:Dict,target:Target,offset=0):Dict|undefined {
  const body=doc[blockKey];
  if (hasRenderFields(kind)) {
    const fields=renderFields(kind,doc);
    if (!fields.length) return;
    return {action:'renderField',schema:actions.renderField as unknown as Dict,
      fields:fields.map(f=>{
        const v=renderValue(kind,doc,f);
        return {...f,...object(v)?{keys:Object.keys(v).length}:v!==undefined?{value:v}:{}};
      }) as unknown as Dict[],
      hint:'Use exact field key and number, enabled or hex color (#RRGGBB / #RRGGBBAA). frame/removeFrame use time as string 0..1 from noon. frame preserves existing keys, seeds constant endpoints. value on a curve requires replaceFrames:true. clear removes the whole field. upgrade:true raises only required file format and nests legacy sun/moon. Check the target version.'};
  }
  if (kind==='localLights') {
    const table=doc[profile(kind).root!];
    if (!object(table)) return;
    return {action:'localLight',schema:actions.localLight as unknown as Dict,
      blocks:Object.keys(table).slice(0,64),total:Object.keys(table).length,
      hint:'Set type and #RRGGBB color for a new namespaced block. Omit unchanged fields. Colored static light requires 1.26.10 for stable use. Light level comes from the block.'};
  }
  if (kind==='featureRule' || kind==='jigsaw') {
    const view=worldRule(kind,doc);
    if (!view) return;
    const fields=view.rows.slice(offset,offset+10).map(({index,kind,position,siblings,parent,children,group,test,value,operator,unwrap})=>({
      index,kind,position,siblings,...parent===undefined?{}:{parent},...children===undefined?{}:{children},
      ...group?{group}:{},...test?{test:test.slice(0,64),operator:operator?.slice(0,24)??'==',value:value?.slice(0,128)??null}:{},
      ...unwrap?{unwrap:true}:{}
    }));
    return {action:'worldRule',schema:actions.worldRule as unknown as Dict,binding:view.binding.slice(0,255),
      phase:kind==='jigsaw'?'step':'pass',current:view.phase.slice(0,64),
      filters:fields as unknown as Dict[],offset,total:view.rows.length,
      ...offset+fields.length<view.rows.length?{next:offset+fields.length}:{},
      hint:'binding: set id ('+(kind==='jigsaw'?'start_pool). step: set step.':'places_feature). pass: set pass.')+
        ' Filter index is preorder, zero based. add to list/group by index (omit if absent), with test and value. wrap a node or change group with group. test patches a leaf. is_biome uses biomeType. move to sibling position. remove deletes a subtree. Use terrainOffset for next page.'};
  }
  if (kind==='feature') {
    const upgrade=featureFormatUpgrade(doc,target);
    const fields=featureFields(doc,target);
    if (!fields.length && !upgrade) return;
    const root=rootKey('feature',doc)!;
    const d=doc[root] as Dict;
    const range=root==='minecraft:multipart_block_column_feature'?columnBounds(d):undefined;
    const group=featureGroup(root.slice(10),d);
    const geology=geologyInfo(root,d);
    const parts=root==='minecraft:tree_feature'?partOptions(d,target):undefined;
    const visible=parts?fields.slice(offset,offset+16):fields;
    const tables=fields.flatMap(spec=>{
      const view=weightedEntries(spec,fieldValue(d,spec));
      if (!view) return [];
      const entries=view.rows.slice(offset,offset+6).map(row=>({...row,id:row.id.slice(0,160)}));
      return [{field:spec.key,...spec.parent?{parent:spec.parent}:{},type:spec.type,count:view.rows.length,total:view.total??null,offset,entries,
        ...offset+entries.length<view.rows.length?{next:offset+entries.length}:{}}];
    });
    return {action:'featureField',schema:actions.featureField as unknown as Dict,
      ...parts?{tree:{offset,fieldCount:fields.length,partCount:parts.length,
        parts:parts.slice(offset,offset+16).map(({operation,field,parent,replace})=>({operation,field,parent,...replace?{replace}:{}})),
        ...offset+16<Math.max(fields.length,parts.length)?{next:offset+16}:{}},
        treeHint:'Use field=key and parent as listed. numbers take number. chance or fractions take numerator and denominator. radii use number and integer weight. decorations use id and optional number or range for count. Lists use zero-based index. Copy an exact tree.parts action to add or remove a part. replace resets all old settings of that part. Preview first. Use terrainOffset for next fields and parts.'}:{},
      ...geology?{geology:geology.layers?
        {innerPlacements:geology.innerPlacements,layers:geology.layers.map(r=>({...r,id:r.id.slice(0,160)}))}:
        {pass:geology.pass,nether:geology.nether,belowSeaLevel:geology.belowSeaLevel,skipDenominator:geology.skipDenominator??null},
        geologyHint:'formula takes number or expression (Molang). floatRange edits existing endpoints with range [min,max] and keeps their spelling. skip_carve_chance is a denominator.'}:{},
      ...tables.length?{tables,weightHint:'Each weightedBlock takes id and weight. Each weightedRange takes number or range, and weight. set updates only supplied values at index. Use add, move (index, to) or remove, leaving at least one entry. Shares apply per row. Use terrainOffset to page.'}:{},
      ...root==='minecraft:search_feature'?{sweep:searchSweep(d),searchHint:'Set search_volume with both min and max integer [x,y,z] offsets. Each min must be <= max. first and last are bounds along the signed axis.'}:{},
      ...root==='minecraft:surface_relative_threshold_feature'?{threshold:surfaceThreshold(d)}:{},
      ...(group?{group:{type:group.type,field:group.field,count:group.rows.length,total:group.total??null,offset,...offset+10<group.rows.length?{next:offset+10}:{},
        entries:group.rows.slice(offset,offset+10).map(row=>({...row,id:row.id.slice(0,128)}))},
        groupHint:'Add with id. Weighted entries need weight > 0. Set by index. For moves, supply index and destination (to). Use terrainOffset for next page. Share is the chance of selection per entry. Aggregate placement order is unspecified.'}:{}),
      fields:visible.map(spec=>({...spec,valueJson:JSON.stringify(fieldValue(d,spec)??null).slice(0,256)})) as unknown as Dict[],
      canUpgradeRange:canUpgradeSnap(doc,target),
      ...upgrade?{upgradeFormat:{...upgrade,field:'format_version',operation:'upgrade'}}:{},
      ...(range?{column:range.map(n=>({height:n,sections:columnSections(d,n).map(row=>({...row,id:row.id.slice(0,256)}))}))}:{}),
      hint:'set: id for feature, block or structure. integer and decimal use number. boolean or marker use enabled (marker toggles a native object). choice or token use choice. range uses [min,max] in range. intRange accepts number or range. Add blocks with id, set/remove with zero-based index. clear: optional value. upgrade on vertical_search_range migrates the field. upgrade:true permits the listed format change.'};
  }
  if (kind==='dimension' && object(doc[dimensionRoot])) {
    const info=dimensionInfo(doc);
    return {action:'dimension',schema:actions.dimension as unknown as Dict,custom:info.custom,modern:info.modern,
      canUpgrade:!info.modern && supportsDimensions(target),canSetClouds:info.custom && supportsClouds(target),
      adjustable:info.adjustable,bounds:info.bounds??null,explicitHeight:info.explicit,highest:info.highest??null,
      biome:info.defaultBiome??null,clouds:info.clouds??null,
      worldgen:(dimensionTerrain(doc)??{mode:'void'}) as unknown as Dict,
      hint:'Use worldgen_edit for flat, hills, islands, void or Java noise in custom dimensions. [min,maxExclusive], multiples of 16. upgrade:true converts dimension_bounds to dimension_height. Biome and clouds apply only to custom IDs. Omit untouched fields. Back up affected worlds before changing bounds.'};
  }
  if (kind==='biome' && object(doc['minecraft:biome'])) {
    const dimensions=replacementDimensions.filter((_,i)=>!i||canReplaceNether(target));
    return {action:'biomeReplacement',schema:actions.biomeReplacement as unknown as Dict,count:replacementList(doc).length,
      targets:Object.fromEntries(dimensions.map(d=>[d,replacementTargets(target,d)])),
      hint:'BP biome. Append with add (dimension, bare targets, amount > 0, noise_frequency_scale > 0). set/remove use zero-based index, preserve rule order. Nether requires 1.26.0. upgrade:true explicitly raises an older document format. Changing or removing a rule affects future generation.'};
  }
  if (kind==='blockCatalog') {
    const entries=Object.keys(doc).filter(k=>k!=='format_version');
    return {action:'blockCatalog',schema:actions.blockCatalog as unknown as Dict,entries:entries.slice(0,16).map(k=>k.slice(0,256)),
      count:entries.length,hint:'RP/blocks.json. set needs alias (sound group or terrain alias), or enabled for isotropic. Optional texture face. replace:true to replace a per-face map. clear removes only that override.'};
  }
  if (kind==='soundEvents') {
    const groups=object(doc.block_sounds)?Object.keys(doc.block_sounds):[];
    return {action:'blockEvent',schema:actions.blockEvent as unknown as Dict,groups:groups.slice(0,16).map(k=>k.slice(0,256)),
      count:groups.length,events:[...sampleKeys(target,'blockEvent')],
      hint:'RP/sounds.json block_sounds. set: event + sound definition. silent/clear: event. inherit: base group. detach: remove base.'};
  }
  if (kind==='voxelShape' && object(doc[voxelRoot])) {
    const {boxes,count,bounds,clips}=voxelInfo(doc);
    return {action:'voxelBox',schema:actions.voxelBox as unknown as Dict,count,boxes:boxes.map(b=>b??null),
      bounds:bounds??null,clips,hint:'1–32 boxes. add needs min and max. Otherwise index is zero-based. Each axis must overlap [0,16] by at least 1 pixel.'};
  }
  if (kind==='block' && object(body) && object(body.description)) {
    const ctx=context(target,typeof doc.format_version==='string'?doc.format_version:undefined);
    const states=stateSchema(body.description);
    const trait=object(body.description.traits)?body.description.traits[multi]:undefined;
    const available=directions.filter(d=>multiCapability(ctx,d).allowed);
    const components=object(body.components)?body.components:{};
    const geo=components[geometry],cube=geometryId(geo);
    const bindings=currentBindings(components);
    const slots=shapeSlots.filter(s=>shapeCapability(ctx,s).allowed);
    const shapeBinding={action:'shapeBinding',schema:actions.shapeBinding as unknown as Dict,slots,
      builtIns:[...builtInShapes],inline:bindings.inline,fullBlock:bindings.fullBlock,
      hint:'collision and culling use shape IDs. rules uses an RP culling ID. set requires id. Omit permutation for base. Replacing inline collision requires replaceInline:true.'};
    return {action:'multiBlock',schema:actions.multiBlock as unknown as Dict,available,
      cubeUV:{action:'cubeUV',schema:actions.cubeUV as unknown as Dict,
        allowed:capability(ctx,'block.full_block_v1').allowed,explicit:geo!==undefined&&fullCube(cube),
        rotatedDown:rotatedDown(cube,ctx.format),
        hint:'Requires an explicit full cube. original uses full_block_v1, format follows the document format. inventory:true edits local item_visual.'},
      shapeBinding,
      blockSound:{action:'blockSound',schema:actions.blockSound as unknown as Dict,allowed:capability(ctx,'block.sound').allowed,
        hint:'Group in RP/sounds.json block_sounds. RP/blocks.json has priority. Omit permutation to edit the base.'},
      direction:object(trait)?trait.direction??null:null,parts:states.find(r=>r.name===multiPart)?.values??[],
      states:states.slice(0,16).map(s=>({name:s.name,values:s.values})),count:states.length,
      hint:'Missing movement defaults to immovable. remove keeps base components and refuses permutations using the part state.'};
  }
}
export function editTerrain(input:Dict,path:string,logical:string,source:string,target:Target) {
  const doc=documentJson(path,source);
  check(object(doc) && typeof input.valueJson==='string','bad_args');
  const raw=parse(input.valueJson,8192);
  const ctx=context(target,typeof doc.format_version==='string'?doc.format_version:undefined);
  if (input.action==='renderField' || input.action==='localLight') {
    const kind=logical.startsWith('RP/')?classifyNative(logical.slice(3),'rp'):undefined;
    let changes;
    if (input.action==='renderField') {
      check(hasRenderFields(kind),'wrong_resource');
      changes=renderPlan(kind,doc,target,args(actions.renderField,raw) as unknown as RenderEdit);
    } else {
      check(kind==='localLights','wrong_resource');
      changes=localLightPlan(doc,target,args(actions.localLight,raw) as unknown as LocalLightEdit);
    }
    return {remove:changes.some(c=>c.value===undefined),text:changes.reduce((s,c)=>patch(s,c.keys,c.value,path),source)};
  }
  if (input.action==='worldRule') {
    const kind=logical.startsWith('BP/')?classifyNative(logical.slice(3),'bp'):undefined;
    check(kind==='featureRule'||kind==='jigsaw','wrong_resource');
    const edit=args(actions.worldRule,raw) as unknown as RuleChange;
    return {remove:edit.operation==='remove'||edit.operation==='unwrap',text:editWorldRule(source,kind,target,edit)};
  }
  if (input.action==='featureField') {
    check(/^BP\/features\/.+\.json$/i.test(logical),'wrong_resource');
    const edit=args(actions.featureField,raw) as unknown as FeatureChange;
    const remove=edit.operation==='remove'||edit.operation==='clear'||edit.operation==='upgrade'||
      edit.operation==='removePart'||edit.operation==='addPart'&&edit.replace!==undefined||
      edit.operation==='set'&&edit.enabled===false&&featureFields(doc,target).some(f=>f.key===edit.field&&f.type==='marker');
    return {remove,text:editFeatureField(source,target,edit)};
  }
  if (input.action==='dimension') {
    check(/^BP\/dimensions\/.+\.json$/i.test(logical) && object(doc[dimensionRoot]),'wrong_resource');
    const edit=args(actions.dimension,raw) as unknown as DimensionEdit;
    const changes=dimensionPlan(doc,target,edit);
    return {remove:changes.some(c=>c.value===undefined),text:changes.reduce((s,c)=>patch(s,c.keys,c.value,path),source)};
  }
  if (input.action==='biomeReplacement') {
    check(/^BP\/biomes\/.+\.json$/i.test(logical) && object(doc['minecraft:biome']),'wrong_resource');
    const edit=args(actions.biomeReplacement,raw) as unknown as ReplacementEdit;
    const changes=replacementPlan(doc,target,edit);
    return {remove:edit.operation==='remove',text:changes.reduce((s,c)=>patch(s,c.keys,c.value,path),source)};
  }
  if (input.action==='cubeUV') {
    const body=doc[blockKey];
    check(/^BP\/blocks\/.+\.json$/i.test(logical) && object(body),'wrong_resource');
    const edit=args(actions.cubeUV,raw);
    const index=edit.permutation;
    const row=typeof index==='number'?(Array.isArray(body.permutations)?body.permutations[index]:undefined):body;
    check(object(row) && (row.components===undefined||object(row.components)), 'wrong_resource');
    const changes=cubeChanges(row.components??{},object(body.components)?body.components:{},ctx,
      edit.mode==='format'?'format':'original',edit.inventory===true);
    const prefix=[blockKey,...typeof index==='number'?['permutations',index]:[],'components'];
    return {remove:false,text:changes.reduce((s,c)=>patch(s,[...prefix,...c.keys],c.value,path),source)};
  }
  if (input.action==='blockCatalog'||input.action==='blockEvent') {
    const events=input.action==='blockEvent';
    check(logical===(events?'RP/sounds.json':'RP/blocks.json'),'wrong_resource');
    const changes=events?blockEventPlan(doc,ctx,args(actions.blockEvent,raw) as unknown as EventEdit):
      catalogPlan(doc,args(actions.blockCatalog,raw) as unknown as CatalogEdit);
    return {remove:changes.some(c=>c.value===undefined),text:changes.reduce((s,c)=>patch(s,c.keys,c.value,path),source)};
  }
  if (input.action==='blockSound') {
    check(/^BP\/blocks\/.+\.json$/i.test(logical) && object(doc[blockKey]),'wrong_resource');
    const edit=args(actions.blockSound,raw) as unknown as BlockSoundEdit;
    const changes=blockSoundPlan(doc[blockKey],ctx,edit);
    return {remove:edit.operation==='clear',text:changes.reduce((s,c)=>patch(s,[blockKey,...c.keys],c.value,path),source)};
  }
  if (input.action==='voxelBox') {
    check(/^BP\/shapes\/.+\.json$/i.test(logical) && object(doc[voxelRoot]),'wrong_resource');
    const edit=args(actions.voxelBox,raw) as unknown as BoxEdit;
    const changes=voxelPlan(doc,edit);
    return {remove:edit.operation==='remove',text:changes.reduce((s,c)=>patch(s,c.keys,c.value,path),source)};
  }
  if (input.action==='shapeBinding') {
    check(/^BP\/blocks\/.+\.json$/i.test(logical) && object(doc[blockKey]),'wrong_resource');
    const edit=args(actions.shapeBinding,raw) as unknown as BindingEdit;
    const changes=bindingPlan(doc[blockKey],context(target,typeof doc.format_version==='string'?doc.format_version:undefined),edit);
    return {remove:edit.operation==='clear'||changes.some(c=>c.value===undefined),
      text:changes.reduce((s,c)=>patch(s,[blockKey,...c.keys],c.value,path),source)};
  }
  if (input.action==='multiBlock') {
    check(/^BP\/blocks\/.+\.json$/i.test(logical) && object(doc[blockKey]),'wrong_resource');
    const edit=args(actions.multiBlock,raw) as unknown as MultiEdit;
    const plan=multiPlan(doc[blockKey],context(target,typeof doc.format_version==='string'?doc.format_version:undefined),edit);
    check(!plan.problem,'invalid_resource');
    return {remove:edit.direction==='remove',text:plan.changes.reduce((s,c)=>patch(s,[blockKey,...c.keys],c.value,path),source)};
  }
  throw new Error('Unexpected terrain action');
}
