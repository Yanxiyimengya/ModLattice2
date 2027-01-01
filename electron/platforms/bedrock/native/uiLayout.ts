import { read as readField } from '../../../serialization/values';
import type {Pair,Rect} from '../../../design2d/scene';
import {pixelWidth} from '../../../design2d/pixelFont';
import type {UILayer} from './uiScene';
export const clamp=(v:number,min:number,max:number)=>Math.max(min,Math.min(max,v));
export const num=(v:unknown,d=0)=>typeof v==='number'&&Number.isFinite(v)?clamp(v,-65536,65536):d;
export const pair=(v:unknown):v is Pair=>Array.isArray(v)&&v.length===2&&v.every(Number.isFinite);
export function anchor(v:unknown):Pair{
  const k=typeof v==='string'?v:'center';
  return [k.includes('left')?0:k.includes('right')?1:.5,k.includes('top')?0:k.includes('bottom')?1:.5];
}
const zero:Pair=[0,0];
function length(value:unknown,wh:Pair,axis:number,d:number,content=zero,max=zero,siblings=zero){
  if(typeof value==='number')return num(value,d);
  if(value==='fill')return wh[axis];
  if(typeof value!=='string'||value.length>128)return d;
  const text=value.replace(/\s/g,'');
  if(!text||!/^[-+]?(?:\d*\.?\d+)(?:%(?:cm|sm|c|x|y)?|px)?(?:[+-](?:\d*\.?\d+)(?:%(?:cm|sm|c|x|y)?|px)?)*$/.test(text))return d;
  let result=0;
  for(const [,n,u] of text.matchAll(/([-+]?\d*\.?\d+)(%(?:cm|sm|c|x|y)?|px)?/g)){
    const basis=u==='%c'?content[axis]:u==='%cm'?max[axis]:u==='%sm'?siblings[axis]:u==='%x'?wh[0]:u==='%y'?wh[1]:wh[axis];
    result+=Number(n)*(u?.startsWith('%')?basis/100:1);
  }
  return num(result,d);
}
const axisOf=(n:UILayer):number=>n.kind==='stack_panel'?(n.attributes.orientation==='horizontal'?0:1):-1;
const dim=(i:number)=>i===0?'width':'height';
const grid=(n:UILayer)=>pair(n.attributes.grid_dimensions)?n.attributes.grid_dimensions:[1,1];
function textWidth(n:UILayer,s:string){
  const size=n.fontSize??10;
  if(n.pixelFont)return (pixelWidth(s)+1)*size/10;
  let w=0;
  for(const c of s)w+=c.charCodeAt(0)>255?1:.58;
  return w*size;
}
function wrap(n:UILayer,text:string,limit:number){
  const lines:string[]=[];
  for(const line of text.split('\n')){
    if(lines.length>=64)break;
    if(textWidth(n,line)<=limit){lines.push(line);continue}
    let row='',w=0;
    for(const word of line.match(/\s+|[^\s\u3000-\u9fff]+|[\u3000-\u9fff]/g)??[]){
      const add=textWidth(n,word);
      if(row&&w+add>limit){lines.push(row.trimEnd());row='';w=0}
      if(lines.length>=64)break;
      if(!row&&!word.trim())continue;
      row+=word;w+=add;
    }
    if(row)lines.push(row.trimEnd());
  }
  return lines.join('\n');
}
function natural(n:UILayer,i:number){
  if(n.kind!=='label')return 0;
  const size=n.fontSize??10,lines=n.text?.split('\n').slice(0,64)??[''];
  return i?(n.pixelFont?size:Math.ceil(size*1.1))*lines.length:
    Math.max(1,...lines.map(s=>Math.ceil(textWidth(n,s))+(n.pixelFont?0:1)));
}
// Intrinsic containers depend on children, percentages on parents. Three bounded
// passes settle ordinary content/fill chains without recursing on cyclic dimensions.
function measure(n:UILayer,parent:Pair,siblings:Pair,pass:number){
  const a=n.attributes,axis=axisOf(n),isGrid=n.kind==='grid';
  const sz=Array.isArray(a.size)?a.size:[];
  const current:Pair=[0,0],sum:Pair=[0,0],max:Pair=[0,0],previous:Pair=[0,0];
  const cells=grid(n);
  const resolve=(final:boolean)=>{
    const label=n.kind==='label'&&n.text&&typeof a.text==='string'?a.text.slice(0,4096):undefined;
    if(label)n.text=label;
    for(const i of [0,1]){
      const field=dim(i);
      const intrinsic=axis===i?sum[i]:max[i];
      const auto=n.kind==='label'?natural(n,i):isGrid?max[i]*cells[i]:axis>=0&&!flex.length?intrinsic:parent[i];
      const fallback=final?auto:pass?n[field]:n.kind==='label'?natural(n,i):parent[i];
      const min=length(readField(a,'min_size',i),parent,i,0,sum,max,siblings);
      const limit=length(readField(a,'max_size',i),parent,i,65536,sum,max,siblings);
      const fit=sz[i]==='fill'&&pass&&!final?n[field]:!final&&pass&&typeof sz[i]==='string'&&sz[i].includes('%c')?
        n[field]:length(sz[i],parent,i,fallback,sum,max,siblings);
      current[i]=clamp(fit,Math.max(0,min),Math.max(0,limit));
      if(!i&&label&&current[0]>0&&(sz[1]==null||sz[1]==='default')&&a.wrap!==false)
        n.text=wrap(n,label,current[0]);
    }
  };
  const flex:UILayer[]=[];
  resolve(false);
  if(pass)for(const c of n.children)if(c.visible){
    previous[0]=Math.max(previous[0],c.width);previous[1]=Math.max(previous[1],c.height);
  }
  const bounds:Pair=isGrid?[current[0]/Math.max(1,cells[0]),current[1]/Math.max(1,cells[1])]:current;
  for(const c of n.children){
    measure(c,bounds,previous,pass);
    if(!c.visible)continue;
    const fill=axis>=0&&readField(c,'attributes','size',axis)==='fill';
    if(fill)flex.push(c);
    for(const i of [0,1]){
      if(!fill||i!==axis)sum[i]+=c[dim(i)];
      max[i]=Math.max(max[i],c[dim(i)]);
    }
  }
  resolve(true);
  if(flex.length){
    const length=Math.max(0,(current[axis]-sum[axis])/flex.length);
    for(const c of flex)c[dim(axis)]=length;
  }
  n.width=current[0];n.height=current[1];
}
function arrange(n:UILayer,r:Rect,stackAxis=-1){
  const a=n.attributes,from=anchor(a.anchor_from),to=n.anchor;
  const o=n.offset;
  const dims:Pair=[r.width,r.height];
  for(const i of [0,1])o[i]=length(readField(a,'offset',i),dims,i,0);
  n.x=r.x+r.width*from[0]-n.width*to[0]+o[0];
  n.y=r.y+r.height*from[1]-n.height*to[1]+o[1];
  if(stackAxis===0)n.x=r.x+o[0];
  if(stackAxis===1)n.y=r.y+o[1];
  const axis=axisOf(n);
  const cursor:Rect={x:n.x,y:n.y,width:n.width,height:n.height};
  if(n.kind==='grid'){
    const [cols,rows]=grid(n);
    cursor.width/=Math.max(cols,1);cursor.height/=Math.max(rows,1);
    for(const [i,c] of n.children.entries()){
      const [x,y]=pair(c.attributes.grid_position)?c.attributes.grid_position:[i%Math.max(1,cols),Math.floor(i/Math.max(1,cols))];
      arrange(c,{...cursor,x:n.x+x*cursor.width,y:n.y+y*cursor.height});
    }
    return;
  }
  for(const c of n.children){
    arrange(c,cursor,axis);
    if(c.visible&&axis===0)cursor.x+=c.width;
    if(c.visible&&axis===1)cursor.y+=c.height;
  }
}
export function layout(root:UILayer,width:number,height:number){
  for(let pass=0;pass<3;pass++)measure(root,[width,height],zero,pass);
  arrange(root,{x:0,y:0,width,height});
}
