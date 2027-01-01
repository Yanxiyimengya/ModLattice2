import { read as readField } from '../../../serialization/values';
import type {Part} from '../../../design2d/scene';
import type {Values} from './uiBindings';
import {num,clamp} from './uiLayout';
import {uiTexture} from './uiPreviewData';
import type {UILayer} from './uiScene';

// Runtime renderers have no child controls. Project their preview onto the
// declared origin, keeping fabricated geometry out of the editable hierarchy.
export function engineParts(node:UILayer,values:Values){
  const renderer=node.attributes.renderer;
  if(typeof renderer!=='string'||!renderer)return;
  const parts:Part[]=[];
  const icon=(key:string,x:number,y:number,width=9,height=9,opacity=1)=>
    parts.push({x,y,width,height,opacity,artwork:{key:uiTexture(key)}});
  const rect=(fill:string,x:number,y:number,width:number,height:number)=>parts.push({x,y,width,height,fill});
  if(renderer==='inventory_item_renderer'){
    const key=values['#item_renderer_data'];
    if(typeof key==='string'&&key.startsWith('textures/'))node.artwork={key};
  }else if(renderer==='hotbar_slots_renderer'){
    const count=clamp(Math.floor(num(readField(values,'#hotbar_grid_dimensions',0),9)),0,32);
    for(let i=0;i<count;i++)icon('hotbar_'+i%9,i*20,0,20,22,.85);
  }else if(['heart_renderer','armor_renderer','hunger_renderer'].includes(renderer)){
    const armor=renderer==='armor_renderer',food=renderer==='hunger_renderer';
    const prefix=armor?'armor':food?'hunger':'heart';
    const amount=num(values['#preview_'+(prefix==='heart'?'health':prefix)]);
    for(let i=0;i<10;i++){
      const x=food?-8-i*8:i*8,y=armor?-10:0;
      icon(prefix+(armor?'_empty':'_background'),x,y);
      const v=amount-i*2;
      if(v>0)icon(prefix+(v<2?'_half':prefix==='heart'?'':'_full'),x,y);
    }
  }else if(renderer==='live_player_renderer'){
    // Static scale reference. No skin, rotation or player data is available here.
    rect('#333570',7,38,16,22);
    rect('#282857',14,42,2,17);
    rect('#434349',7,58,16,4);
    rect('#ad765a',-1,18,32,22);
    rect('#995c49',-1,21,2,17);
    rect('#995c49',23,21,2,17);
    rect('#814c38',-1,37,32,3);
    rect('#0d8c93',-1,15,32,8);
    rect('#14b5b7',7,15,16,24);
    rect('#118f99',7,16,2,23);
    rect('#07838a',20,16,3,23);
    rect('#0ca7aa',11,25,2,10);
    rect('#0e9ea1',14,30,3,9);
    rect('#0c999b',19,21,1,11);
    rect('#2b2c69',19,43,3,12);
    rect('#3f4080',8,42,5,4);
    rect('#36374a',7,57,7,3);
    rect('#353649',16,57,7,3);
    rect('#a06048',11,14,8,4);
    icon('icon_steve',7,-1,16,16);
  }
  node.parts=parts.length?parts:undefined;
}
