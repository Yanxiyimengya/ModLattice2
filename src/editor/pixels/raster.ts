export type Point = {x:number; y:number};
export type Size = {width:number; height:number};
export type Region = Point & Size & {mask?:Uint8Array};
export type Clip = Region & {data:Uint32Array};
export type Plot = (x:number,y:number)=>void;
export type Shape = 'line'|'rectangle'|'ellipse';
export type Transform = 'flipX'|'flipY'|'rotate';
export const clamp = (n:number, max:number) => Math.max(0,Math.min(n,max));
export const full = ({width,height}:Size):Region => ({x:0,y:0,width,height});
export function inside(area:Region,x:number,y:number) {
  x-=area.x; y-=area.y;
  return x>=0 && y>=0 && x<area.width && y<area.height && (!area.mask || !!area.mask[y*area.width+x]);
}
export function bounds(a:Point,b:Point):Region {
  return {x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),width:Math.abs(a.x-b.x)+1,height:Math.abs(a.y-b.y)+1};
}

// The desktop renderer and ImageData use little-endian RGBA bytes.
export function color(hex:string) {
  const value=hex.replace(/^#/,'');
  const s=value.length<=4 ? [...value].map(c=>c+c).join('') : value;
  return Number.parseInt((s.slice(6,8)||'ff')+s.slice(4,6)+s.slice(2,4)+s.slice(0,2),16)>>>0;
}
export function hex(value:number) {
  let text='#';
  for(let i=0;i<32;i+=8) text+=((value>>>i)&255).toString(16).padStart(2,'0');
  return text.toUpperCase();
}
export function over(bottom:number,top:number,opacity=100) {
  const a=(top>>>24)*opacity/100;
  if (!a) return bottom;
  if (a===255) return top;
  const b=(bottom>>>24)*(1-a/255), alpha=a+b;
  const channel=(shift:number)=>Math.round((((top>>>shift)&255)*a+((bottom>>>shift)&255)*b)/alpha);
  return (channel(0) | channel(8)<<8 | channel(16)<<16 | Math.round(alpha)<<24)>>>0;
}

// Round half-pixel ties toward the same axis in both directions.
export function line(a:Point,b:Point,plot:Plot) {
  const dx=b.x-a.x, dy=b.y-a.y;
  const n=Math.max(Math.abs(dx),Math.abs(dy));
  if(!n) return plot(a.x,a.y);
  for(let i=0;i<=n;i++) plot(a.x+Math.floor(i*dx/n+.5),a.y+Math.floor(i*dy/n+.5));
}
export function constrain(a:Point,b:Point,diagonal:boolean):Point {
  const x=b.x-a.x, y=b.y-a.y;
  if(diagonal) {
    if(Math.abs(y)<Math.abs(x)*.4142)return {x:b.x,y:a.y};
    if(Math.abs(x)<Math.abs(y)*.4142)return {x:a.x,y:b.y};
  }
  const n=Math.max(Math.abs(x),Math.abs(y));
  return {x:a.x+(x<0?-n:n),y:a.y+(y<0?-n:n)};
}

// Intersect each pixel row with the ellipse. Add the transposed spans at
// shallow slopes so a one-pixel outline remains closed even on flat ellipses.
export function shape(kind:Shape,a:Point,b:Point,filled:boolean,plot:Plot) {
  if(kind==='line'||a.x===b.x||a.y===b.y) return line(a,b,plot);
  const {x,y,width:w,height:h}=bounds(a,b);
  function span(i:number,n:number,length:number) {
    if(kind==='rectangle') return 0;
    const d=(2*i+1-n)/(n-.5);
    return Math.min((length-1)>>1,Math.round(length/2*(1-Math.sqrt(1-d*d))));
  }
  for(let v=0;v<h;v++) {
    const left=span(v,h,w);
    if(filled) for(let u=left;u<w-left;u++) plot(x+u,y+v);
    else { plot(x+left,y+v); plot(x+w-1-left,y+v); }
  }
  if(!filled) for(let u=0;u<w;u++) {
    const top=span(u,w,h);
    plot(x+u,y+top); plot(x+u,y+h-1-top);
  }
}

export interface Brush extends Size {
  size:number; round:boolean; mirrorX:boolean; mirrorY:boolean; selection?:Region;
}
export function brush(data:Uint32Array,ink:number,options:Brush,undoStamp?:number[]):Plot {
  const {width:w,height:h,size,round,mirrorX,mirrorY,selection}=options;
  function dot(x:number,y:number) {
    if(x<0||x>=w||y<0||y>=h||selection&&!inside(selection,x,y))return;
    const i=y*w+x;
    if(data[i]===ink)return;
    undoStamp?.push(i,data[i]);
    data[i]=ink;
  }
  const offset=size>>1;
  const spans=Array.from({length:size},(_,i)=>{
    const d=2*i+1-size;
    const diameter=size-.5;
    return round?Math.round((size-Math.sqrt(diameter*diameter-d*d))/2):0;
  });
  return (x,y)=>{
    for(let j=0;j<size;j++) for(let i=spans[j];i<size-spans[j];i++) {
      const px=x+i-offset, py=y+j-offset;
      dot(px,py);
      if(mirrorX) dot(w-1-px,py);
      if(mirrorY) dot(px,h-1-py);
      if(mirrorX&&mirrorY) dot(w-1-px,h-1-py);
    }
  };
}

export function colorRamp(from:number,to:number,length:number) {
  const steps=length-1;
  return Uint32Array.from({length},(_,i)=>{
    let value=0;
    for(let j=0;j<32;j+=8) value|=Math.round((((from>>>j)&255)*(steps-i)+((to>>>j)&255)*i)/steps)<<j;
    return value;
  });
}
export function gradient(data:Uint32Array,w:number,area:Region,a:Point,b:Point,from:number,to:number) {
  const dx=b.x-a.x,dy=b.y-a.y,n=dx*dx+dy*dy||1;
  const ramp=colorRamp(from,to,256);
  for(let y=area.y;y<area.y+area.height;y++) for(let x=area.x;x<area.x+area.width;x++) {
    if(inside(area,x,y)) data[y*w+x]=ramp[clamp(Math.round(((x-a.x)*dx+(y-a.y)*dy)*255/n),255)];
  }
}

// The wand and the paint bucket share channel tolerance, selection clipping
// and four-neighbour connectivity. Scan runs instead of recursing per pixel.
export function flood(data:Uint32Array, size:Size, seed:Point, tolerance:number, contiguous:boolean, limit?:Region):Region|undefined {
  const {width:w,height:h}=size;
  if(!inside(limit??full(size),seed.x,seed.y))return;
  const target=data[seed.y*w+seed.x], mask=new Uint8Array(data.length);
  let x0=w,y0=h,x1=-1,y1=-1;
  function matches(x:number,y:number) {
    const index=y*w+x;
    if(mask[index] || limit&&!inside(limit,x,y)) return false;
    const v=data[index];
    if(v===target || (v>>>24)===0 && (target>>>24)===0)return true;
    if(!tolerance)return false;
    for(let j=0;j<32;j+=8) if(Math.abs(((v>>>j)&255)-((target>>>j)&255))>tolerance)return false;
    return true;
  }
  function mark(x:number,y:number) {
    mask[y*w+x]=1;
    x0=Math.min(x0,x); x1=Math.max(x1,x); y0=Math.min(y0,y); y1=Math.max(y1,y);
  }
  if(!contiguous) {
    for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(matches(x,y))mark(x,y);
  } else {
    const pending=[seed.y*w+seed.x];
    while(pending.length) {
      const index=pending.pop()!, y=Math.floor(index/w);
      let x=index%w;
      if(!matches(x,y))continue;
      while(x>0 && matches(x-1,y))x--;
      let up=false,down=false;
      for(;x<w&&matches(x,y);x++) {
        mark(x,y);
        const above=y>0&&matches(x,y-1), below=y<h-1&&matches(x,y+1);
        if(above&&!up)pending.push((y-1)*w+x);
        if(below&&!down)pending.push((y+1)*w+x);
        up=above; down=below;
      }
    }
  }
  const area=bounds({x:x0,y:y0},{x:x1,y:y1});
  return {...area,mask:crop(mask,w,area)};
}
function crop<T extends Uint8Array|Uint32Array>(data:T,w:number,area:Region):T {
  const out=data.slice(0,area.width*area.height);
  for(let i=0;i<area.height;i++) {
    const start=(area.y+i)*w+area.x;
    out.set(data.subarray(start,start+area.width),i*area.width);
  }
  return out as T;
}
export function extract(data:Uint32Array,w:number,area:Region):Clip {
  return {...area,data:crop(data,w,area)};
}
export function scale(clip:Clip,area:Region):Clip {
  const {width,height}=area;
  const result:Clip={...area,data:new Uint32Array(width*height),mask:clip.mask&&new Uint8Array(width*height)};
  for(let y=0;y<height;y++){
    const row=Math.floor((y+.5)*clip.height/height)*clip.width;
    for(let x=0;x<width;x++){
      const i=row+Math.floor((x+.5)*clip.width/width);
      result.data[y*width+x]=clip.data[i];
      if(result.mask)result.mask[y*width+x]=clip.mask![i];
    }
  }
  return result;
}
export function fill(data:Uint32Array,w:number,area:Region,value:number) {
  for(let i=0;i<area.height;i++) {
    const start=(area.y+i)*w+area.x;
    if(!area.mask) data.fill(value,start,start+area.width);
    else for(let j=0;j<area.width;j++)if(area.mask[i*area.width+j]) data[start+j]=value;
  }
}
export function place(data:Uint32Array,size:Size,clip:Clip,x:number,y:number):Region|undefined {
  const left=Math.max(0,x), top=Math.max(0,y);
  const right=Math.min(size.width,x+clip.width), bottom=Math.min(size.height,y+clip.height);
  if(left>=right||top>=bottom)return;
  const region=bounds({x:left,y:top},{x:right-1,y:bottom-1});
  if(clip.mask)region.mask=crop(clip.mask,clip.width,{...region,x:left-x,y:top-y});
  for(let v=top;v<bottom;v++)for(let u=left;u<right;u++){
    const index=(v-y)*clip.width+u-x;
    if(!clip.mask||clip.mask[index]) {
      const k=v*size.width+u;
      data[k]=over(data[k],clip.data[index]);
    }
  }
  return region;
}
export function transform(clip:Clip,kind:Transform):Clip {
  const {width:w,height:h,x,y}=clip;
  const rotate=kind==='rotate';
  const out:Clip={x,y,width:rotate?h:w,height:rotate?w:h,data:new Uint32Array(w*h),
    mask:clip.mask&&new Uint8Array(w*h)};
  for(let i=0;i<h;i++)for(let j=0;j<w;j++) {
    const k=rotate?j*h+(h-1-i):kind==='flipX'?i*w+(w-1-j):(h-1-i)*w+j;
    out.data[k]=clip.data[i*w+j];
    if(out.mask)out.mask[k]=clip.mask![i*w+j];
  }
  return out;
}

// Keep the source immutable throughout a gesture. First turn by exact
// quarters, then decompose the remaining ±45° into three integer shears.
// Each shear translates a row or column as a unit. Two pixels can never
// land on the same destination, even for thin lines or isolated dots.
export function rotateInto(data:Uint32Array,size:Size,clip:Clip,degrees:number):Region|undefined {
  if(!Number.isFinite(degrees))return;
  const angle=((degrees%360)+360)%360;
  if(!angle)return;
  const {x,y,width:w,height:h}=clip;
  const {width,height}=size;
  const signed=angle>180?angle-360:angle;
  const turns=Math.sign(signed)*Math.ceil((Math.abs(signed)-45)/90),q=(turns+4)%4;
  const rad=(signed-90*turns)*Math.PI/180;
  const shear=-Math.tan(rad/2),sine=Math.sin(rad);
  const rw=q%2?h:w,rh=q%2?w:h;
  const cx=(rw-1)/2,cy=(rh-1)/2;
  // Opposite offsets avoid position drift when one dimension is odd.
  const ox=x+Math.trunc((w-rw)/2),oy=y+Math.trunc((h-rh)/2);
  // The rotated corners plus the accumulated rounding error of the shears.
  const rx=Math.ceil(cx*Math.cos(rad)+cy*Math.abs(sine))+2;
  const ry=Math.ceil(cy*Math.cos(rad)+cx*Math.abs(sine))+2;
  const left=Math.max(0,Math.floor(ox+cx)-rx),right=Math.min(width,Math.ceil(ox+cx)+rx+1);
  const top=Math.max(0,Math.floor(oy+cy)-ry),bottom=Math.min(height,Math.ceil(oy+cy)+ry+1);
  const pitch=right-left,mask=new Uint8Array(pitch*(bottom-top));
  let x0=right,x1=-1,y0=bottom,y1=-1,hits=0;
  fill(data,width,clip,0);
  for(let v=0;v<h;v++){
    for(let u=0;u<w;u++){
      const source=v*w+u;
      if(clip.mask&&!clip.mask[source])continue;
      let i=q===0?u:q===1?h-1-v:q===2?w-1-u:v;
      let j=q===0?v:q===1?u:q===2?h-1-v:w-1-u;
      i+=Math.round((j-cy)*shear);
      j+=Math.round((i-cx)*sine);
      i+=Math.round((j-cy)*shear);
      i+=ox;j+=oy;
      if(i<0||j<0||i>=width||j>=height)continue;
      const k=j*width+i;
      data[k]=data[k]?over(data[k],clip.data[source]):clip.data[source];
      mask[(j-top)*pitch+i-left]=1;
      x0=Math.min(x0,i);x1=Math.max(x1,i);y0=Math.min(y0,j);y1=Math.max(y1,j);
      hits++;
    }
  }
  if(!hits)return;
  const result=bounds({x:x0,y:y0},{x:x1,y:y1});
  if(hits!==result.width*result.height)result.mask=crop(mask,pitch,{...result,x:x0-left,y:y0-top});
  return result;
}

export function rotationAngle(area:Region,from:Point,to:Point,snap:boolean) {
  const cx=area.x+area.width/2,cy=area.y+area.height/2;
  const angle=(p:Point)=>Math.atan2(p.y-cy,p.x-cx);
  const step=snap?15:1;
  const delta=Math.round((angle(to)-angle(from))*180/Math.PI/step)*step;
  return ((delta+540)%360)-180;
}
