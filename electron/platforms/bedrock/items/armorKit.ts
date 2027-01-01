import {PNG} from 'pngjs';
import {attachment,generatedPath} from '../attachmentTemplate';
import {pretty,type Catalog} from '../bedrock';
import {digest,encodeText,projectFile} from '../../../files';
import {failure} from '../../../i18n';
import {armorPieces,type ArmorPiece} from './presets';
import {newItemIcon} from '../references/atlas';

// Player space is measured in sixteenths of a block. Both limbs share a
// mirrored UV island so that a single 64 x 32 skin can be painted by hand.
function bones(piece:ArmorPiece){
  const limb=(name:string,pivot:number[],origin:number[],size:number[],uv:number[],mirror=false)=>({
    name,pivot,mirror,cubes:[{origin,size,uv,inflate:piece==='leggings'?.45:1}]
  });
  const torso=limb('body',[0,24,0],[-4,12,-2],[8,12,4],[16,16]);
  if(piece==='helmet')return [limb('head',[0,24,0],[-4,24,-4],[8,8,8],[0,0])];
  if(piece==='chestplate')return [torso,...[-1,1].map(side=>limb(side<0?'rightArm':'leftArm',
    [5*side,22,0],[side<0?-8:4,12,-2],[4,12,4],[40,16],side>0))];
  return [...piece==='leggings'?[torso]:[],...[-1,1].map(side=>limb(side<0?'rightLeg':'leftLeg',
    [1.9*side,12,0],[1.9*side-2,0,-2],[4,12,4],[0,16],side>0))];
}

// Original steel and brass starter. Cut-outs are in the skin, not baked into
// the geometry. A full-size replacement can therefore change the silhouette.
function skin(piece:ArmorPiece){
  const png=new PNG({width:64,height:32});
  const ramp=[0x1e3146,0x36566e,0x547c90,0x86b6c0,0xc5ebdf,0xe3ab52,0xffde8d,0x39d5c4];
  for(let y=0;y<32;y++)for(let x=0;x<64;x++){
    const helmet=piece==='helmet';
    if(helmet){
      if(y>=16||x>=32||y<8&&(x<8||x>=16)||x>=8&&x<16&&y>=11&&(x>8&&x<15||y>=14))continue;
    }else{
      if(y<16)continue;
      if(piece==='chestplate'&&(x<16||x>=56||x>=40&&y>=26||x>=40&&y<20&&(x<44||x>=48)))continue;
      if(piece==='leggings'&&(x>=40||x>=16&&(y<28||y>30)))continue;
      if(piece==='boots'&&(x>=16||y<26&&!(y<20&&x>=8&&x<12)))continue;
    }
    const w=helmet?8:4, u=x%w;
    let k=u===0?1:u===1?3:2;
    if(y===(helmet?8:20)||y===30)k=4;
    if(y===(helmet?9:piece==='boots'?26:piece==='leggings'?29:24))k=5+(u===1?1:0);
    if(y===(helmet?15:31))k=0;
    if(helmet&&[11,12].includes(x)&&[9,10].includes(y)||piece==='chestplate'&&[23,24].includes(x)&&[23,24,25].includes(y))k=7;
    png.data.writeUInt32BE(ramp[k]*256+255,(64*y+x)*4);
  }
  return PNG.sync.write(png);
}

function inventoryIcon(piece:ArmorPiece){
  const png=new PNG({width:16,height:16});
  const shape=(x:number,y:number)=>{
    if(x<2||x>13||y<2||y>13)return false;
    switch(piece){
      case 'helmet':return y<=11&&(y<7||x<5||x>10)&&(y>2||x>=4&&x<=11);
      case 'chestplate':return (y>=5||x<=5||x>=10)&&(y<=7||x>=4&&x<=11);
      case 'leggings':return x>=3&&x<=12&&(y<=5||x<=6||x>=9);
      case 'boots':return y>=6&&(x<=6||x>=9)&&(y>=10||x>=3&&x<=12);
    }
  };
  for(let y=2;y<14;y++)for(let x=2;x<14;x++){
    if(!shape(x,y))continue;
    const edge=!shape(x+1,y)||!shape(x,y+1);
    const color=edge?0x1e3146ff:y===(piece==='boots'?7:4)?0xffcd70ff:
      !shape(x-1,y)||!shape(x,y-1)?0xc5ebdfff:x<7?0x86b6c0ff:0x547c90ff;
    png.data.writeUInt32BE(color,(y*16+x)*4);
  }
  return PNG.sync.write(png);
}
export async function armorKit(root:string,catalog:Catalog,id:string,piece:ArmorPiece,preview:boolean){
  const rp=catalog.roots.rp;
  if(rp===undefined||!armorPieces.includes(piece))throw failure('errors.contentType');
  const stem=piece+'_'+digest(Buffer.from(id)).slice(0,16);
  const identifier='geometry.ml.armor.'+stem;
  const texture='textures/models/armor/'+stem;
  if(catalog.objects.some(o=>o.attachment?.items.includes(id)||o.id===identifier||o.path===rp+texture+'.tga'))
    throw failure('errors.idTaken');
  const model={format_version:'1.12.0','minecraft:geometry':[{
    description:{identifier,texture_width:64,texture_height:32,visible_bounds_width:3,visible_bounds_height:3,visible_bounds_offset:[0,1,0]},
    bones:bones(piece)
  }]};
  const files:[string,object|Buffer][]=[
    [rp+'models/entity/'+stem+'.geo.json',model],[rp+texture+'.png',skin(piece)],
    [generatedPath(rp,id),attachment(id,identifier,texture,true)]
  ];
  const icon=await newItemIcon(root,catalog,'textures/items/'+stem,inventoryIcon(piece),preview);
  const changes=await Promise.all(files.map(async([path,value])=>({file:await projectFile(root,path,preview?'plan':true),
    hash:null,data:Buffer.isBuffer(value)?value:encodeText(path,pretty(value))})));
  return {key:icon.key,changes:[...changes,...icon.changes]};
}
