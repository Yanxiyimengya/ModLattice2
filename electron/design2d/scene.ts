// Logical units only. The host owns serialization, documents, undo and asset lookup.
export interface Point {x:number; y:number}
export interface Rect extends Point {width:number; height:number}
export type Pair=[number,number];
export type Insets=[number,number,number,number];
export interface Artwork {
  key:string;
  uv?:Pair;
  crop?:Pair;
  smooth?:boolean;
  tint?:[number,number,number];
  tiled?:boolean;
  repeat?:'x'|'y';
  reveal?:number;
  direction?:'left'|'right'|'up'|'down';
}
export interface Part extends Rect {artwork?:Artwork;fill?:string;opacity?:number}
export interface Sprite {
  source:CanvasImageSource;
  width:number;height:number;
  base?:Pair;
  border?:Insets;
  tiled?:boolean;
}
export interface Layer extends Rect {
  id:string;
  name:string;
  kind:string;
  parent:string;
  children:Layer[];
  depth:number;
  order:number;
  visible:boolean;
  opacity:number;
  clip?:boolean;
  fill?:string;
  text?:string;
  color?:string;
  fontSize?:number;
  pixelFont?:boolean;
  align?:CanvasTextAlign;
  artwork?:Artwork;
  parts?:Part[];
  shadow?:boolean;
  propagateOpacity?:boolean;
  cumulativeOrder?:boolean;
  placeholder?:string;
  readOnly?:boolean;
  fixed?:boolean;
  anchor?:Pair;
  container?:boolean;
}
export interface Scene {
  width:number; height:number;
  roots:Layer[];
}
export interface Camera extends Point {zoom:number}
export type Grip='n'|'s'|'e'|'w'|'ne'|'nw'|'se'|'sw'|'move';
export const grips:Grip[]=['nw','n','ne','e','se','s','sw','w'];
export function mapPoint(camera:Camera,p:Point):Point {
  return {x:(p.x-camera.x)/camera.zoom,y:(p.y-camera.y)/camera.zoom};
}
export function zoomTo(camera:Camera,p:Point,value:number):Camera {
  const before=mapPoint(camera,p);
  const zoom=Math.min(32,Math.max(.05,value));
  return {x:p.x-before.x*zoom,y:p.y-before.y*zoom,zoom};
}
export function fitScene(view:Pair,scene:Pair):Camera {
  const zoom=Math.max(.05,Math.min(8,(view[0]-72)/scene[0],(view[1]-72)/scene[1]));
  return {x:(view[0]-scene[0]*zoom)/2,y:(view[1]-scene[1]*zoom)/2,zoom};
}
export function transformRect(r:Rect,grip:Grip,delta:Point,step=1):Rect {
  const snap=(start:number,n:number)=>!n?0:step<=1?Math.round(n):Math.round((start+n)/step)*step-start;
  const dx=snap(r.x+(grip.includes('e')&&grip!=='move'?r.width:0),delta.x);
  const dy=snap(r.y+(grip.includes('s')?r.height:0),delta.y);
  let {x,y,width,height}=r;
  if(grip==='move') return {x:x+dx,y:y+dy,width,height};
  const right=x+width,bottom=y+height;
  if(grip.includes('w')){x=Math.min(right-1,x+dx);width=right-x}
  if(grip.includes('n')){y=Math.min(bottom-1,y+dy);height=bottom-y}
  if(grip.includes('e'))width=Math.max(1,width+dx);
  if(grip.includes('s'))height=Math.max(1,height+dy);
  return {x,y,width,height};
}
export function contains(r:Rect,p:Point){
  return p.x>=r.x && p.y>=r.y && p.x<r.x+r.width && p.y<r.y+r.height;
}
export function ordered(layers:Layer[]){
  return [...layers].sort((a,b)=>a.order-b.order);
}
interface DrawEntry {node:Layer;alpha:number;order:number;clip?:Rect}
function intersection(a:Rect|undefined,b:Rect){
  if(!a)return b;
  const x=Math.max(a.x,b.x),y=Math.max(a.y,b.y);
  return {x,y,width:Math.max(0,Math.min(a.x+a.width,b.x+b.width)-x),
    height:Math.max(0,Math.min(a.y+a.height,b.y+b.height)-y)};
}
// Painting and picking share visibility, clipping and stable layer ordering.
export function displayList(roots:Layer[]){
  const result:DrawEntry[]=[];
  for(const root of ordered(roots)){
    const group:DrawEntry[]=[];
    function add(node:Layer,base:number,inherited:number,outer?:Rect){
      if(!node.visible)return;
      const alpha=inherited*(node.opacity??1),order=base+node.order;
      const clip=node.clip?intersection(outer,node):outer;
      if(clip&&(!clip.width||!clip.height))return;
      group.push({node,alpha,order,clip});
      const children=root.cumulativeOrder?node.children:ordered(node.children);
      for(const child of children)add(child,order,node.propagateOpacity===false?inherited:alpha,clip);
    }
    add(root,0,1);
    if(root.cumulativeOrder)group.sort((a,b)=>a.order-b.order);
    result.push(...group);
  }
  return result;
}
export function hitTest(roots:Layer[],p:Point):Layer|undefined{
  for(const {node,clip,alpha} of displayList(roots).reverse())
    if(alpha&&(!clip||contains(clip,p))&&contains(node,p))return node;
}
export function sliceAxis(src:number,dest:number,base:number,lead:number,trail:number){
  // Tiny targets and sprites with a zero-width centre must never invert a source rect.
  if(lead+trail>=base&&dest>base)return {s:[0,0,src,src],d:[0,0,dest,dest]};
  const ratio=Math.min(1,base/(lead+trail||1));
  const target=Math.min(ratio,dest/(lead+trail||1));
  return {s:[0,lead*ratio*src/base,src-trail*ratio*src/base,src],
          d:[0,lead*target,dest-trail*target,dest]};
}
