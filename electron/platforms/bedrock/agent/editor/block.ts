import {sharedRenderMethods} from '../../componentContract';
import {choice,int,shape,str,type Schema} from '../../../../agent/core/schema';
import {check,object,type Dict} from '../../../../agent/node/data';
import {feedbackFault} from './diagnostics';
import {put} from '../../entities/edit';
import {documentJson,type Catalog} from '../../bedrock';
import {miningField,miningTicks,otherMiningField} from '../../blocks/mining';
import {fullBlock} from '../../blocks/materials';

const number=(minimum:number,maximum:number):Schema=>({type:'number',minimum,maximum});
const vector=(min:number):Schema=>({type:'array',items:number(min,24),minItems:3,maxItems:3});
const box=shape({origin:vector(-8),size:vector(0)});
const flag:Schema={type:'boolean'};
export const blockInput=shape({
  collision:flag,selection:flag,
  collisionBoxes:{type:'array',items:box,minItems:1,maxItems:16,description:'Instead of collision. Origin relative to bottom center, in pixels.'},
  selectionBox:box,
  light:int(0,15),breakTime:{...number(0,3600),description:'Base mining time in seconds.'},blastResistance:number(0,3600000),friction:number(0,0.9),
  texture:str(160,'Existing terrain atlas key. Use artwork_import to create and bind new textures.'),
  mapColor:str(7,'#RRGGBB'),renderMethod:choice(...sharedRenderMethods),ambientOcclusion:number(0,10),faceDimming:flag
},[]);

export function editBlock(path:string,text:string,input:Dict,catalog:Catalog){
  check(Object.keys(input).length>0,'bad_args');
  const root=['minecraft:block','components'];
  const doc=documentJson(path,text),format=doc.format_version;
  const components=doc['minecraft:block'].components??{};
  function set(name:string,value:unknown,...tail:string[]){
    if(value!==undefined)text=put([...root,'minecraft:'+name,...tail],value)(text,path);
  }
  const {collision,selection,collisionBoxes,selectionBox,texture}=input;
  check((collision===undefined||!collisionBoxes)&&(selection===undefined||!selectionBox),'bad_args');
  set('collision_box',Array.isArray(collisionBoxes)&&collisionBoxes.length===1?collisionBoxes[0]:collisionBoxes??collision);
  set('selection_box',selectionBox??selection);
  set('light_emission',input.light);
  set('friction',input.friction);
  function field(id:string,key:string,value:string|number){
    if(object(components['minecraft:'+id]))set(id,value,key);
    else set(id,{[key]:value});
  }
  if(typeof input.mapColor==='string'){
    check(/^#[0-9a-f]{6}$/i.test(input.mapColor),'bad_args');
    if(object(components['minecraft:map_color']))field('map_color','color',input.mapColor);
    else set('map_color',input.mapColor);
  }
  if(typeof input.breakTime==='number'){
    const other=otherMiningField(format);
    if(components['minecraft:destructible_by_mining']?.[other]!==undefined)
      text=put([...root,'minecraft:destructible_by_mining',other],undefined)(text,path);
    field('destructible_by_mining',miningField(format),input.breakTime*(miningTicks(format)?20:1));
  }
  if(typeof input.blastResistance==='number')field('destructible_by_explosion','explosion_resistance',input.blastResistance);
  const material={texture,render_method:input.renderMethod,ambient_occlusion:input.ambientOcclusion,face_dimming:input.faceDimming};
  if(Object.values(material).some(v=>v!==undefined)){
    if(typeof texture==='string'&&!Object.hasOwn(catalog.terrain??{},texture))
      feedbackFault('not_found','Use an existing terrain atlas key or bind a project texture via artwork_import.');
    const base=components['minecraft:material_instances']?.['*'];
    if(!texture&&(!object(base)||!base.texture))feedbackFault('bad_args','Bind a block texture before setting material properties.');
    if(!components['minecraft:geometry'])set('geometry',fullBlock);
    for(const [key,value] of Object.entries(material))set('material_instances',value,'*',key);
  }
  return text;
}
