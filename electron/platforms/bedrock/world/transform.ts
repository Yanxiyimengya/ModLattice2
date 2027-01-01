import type {Block} from './types';
import {matchesKnown,traitsFor,type StateContext} from './stateRules';

// X increases east, Z south. Reflect X first, then rotate clockwise around Y.
const compass=['north','east','south','west'];
const six=['down','up','north','south','west','east'];
const south=['south','west','north','east'];
const stairs=['east','west','south','north'];
const rails=['ns','ew','e','w','n','s','es','sw','nw','en'];
export const heading=(s:string,r:number,m=false)=>{
  const n=compass.indexOf(s);
  return n<0?s:compass[((m?-n:n)+r+4)%4];
};
export function facing(n:number,r:number,m=false){return six.indexOf(heading(six[n],r,m));}
export const orientKey=/facing|axis|direction|rotation|north|east|south|west|hinge|orientation|rail_direction|corner|block_face|huge_mushroom_bits/;
export function transform(block:Block,r:number,m:boolean,ctx?:StateContext):Block{
  if(!r&&!m)return block;
  const b=block.states,s={...b};
  if(!Object.keys(b).some(k=>orientKey.test(k)))return block;
  const defs=traitsFor(ctx,block.name);
  if(!defs||!matchesKnown(block,defs))throw Error('direction');
  const dir=(n:string)=>heading(n,r,m);
  const swap=(a:string)=>r%2?(a==='x'?'z':a==='z'?'x':a):a;
  for(const [k,v] of Object.entries(b)){
    if(!orientKey.test(k))continue;
    if(!defs.some(d=>d.name===k))throw Error('direction');
    const str=String(v),n=Number(v);
    const code=(table:string[])=>table.indexOf(dir(table[n]));
    if(/^(wall_connection_type_|minecraft:connection_|redstone_|pale_moss_carpet_side_)(east|west|south|north)$/.test(k)){
      s[k.replace(/east|west|north|south$/,dir)]=v;
    }else switch(k){
      case 'minecraft:cardinal_direction':case 'minecraft:facing_direction':case 'minecraft:block_face':
      case 'torch_facing_direction':s[k]=dir(str);break;
      case 'pillar_axis':case 'portal_axis':s[k]=swap(str);break;
      case 'weirdo_direction':s[k]=code(stairs);break;
      case 'facing_direction':s[k]=facing(n,r,m);break;
      case 'direction':
        s[k]=code(block.name.endsWith('trapdoor')?['east','west','south','north']:south);break;
      case 'coral_direction':s[k]=code(['west','east','north','south']);break;
      case 'coral_fan_direction':s[k]=r%2?1-n:n;break;
      case 'door_hinge_bit':s[k]=m?1-n:n;break;
      case 'minecraft:corner':s[k]=m?str.replace(/left|right/,a=>a==='left'?'right':'left'):str;break;
      case 'orientation':s[k]=str.split('_').map(dir).join('_');break;
      case 'lever_direction':
        s[k]=r%2?str.replace(/north_south|east_west/,a=>a==='north_south'?'east_west':'north_south'):str;
        if(compass.includes(str))s[k]=dir(str);
        break;
      case 'ground_sign_direction':s[k]=((m?-n:n)+4*r+16)%16;break;
      case 'vine_direction_bits':case 'multi_face_direction_bits':{
        const map=k==='vine_direction_bits'?south:['down','up','south','west','north','east'];
        s[k]=map.reduce((bits,d,i)=>bits|(((n>>i)&1)<<map.indexOf(dir(d))),0);break;
      }
      case 'rail_direction':{
        const path=[...rails[n]].map(c=>dir(compass.find(a=>a[0]===c)!)[0]).sort().join('');
        s[k]=rails.findIndex(a=>[...a].sort().join('')===path);break;
      }
      case 'huge_mushroom_bits':{
        if(n>=1&&n<=9){
          let x=(n-1)%3-1,z=Math.floor((n-1)/3)-1;
          if(m)x=-x;
          for(let i=0;i<r;i++)[x,z]=[-z,x];
          s[k]=5+x+3*z;
        }
        break;
      }
      case 'rotation':if(block.name!=='minecraft:jigsaw'||Number(b.facing_direction)<2)throw Error('direction');break;
      default:throw Error('direction');
    }
  }
  const next={...block,states:s};
  if(!matchesKnown(next,defs))throw Error('direction');
  return next;
}
