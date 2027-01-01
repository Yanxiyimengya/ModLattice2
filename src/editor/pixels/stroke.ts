import { bounds, brush, clamp, color, constrain, extract, fill, full, gradient, inside, line, place, rotateInto, rotationAngle, scale, shape,
  type Clip, type Plot, type Point, type Region } from './raster';
import type { PixelModel, Tool } from './model';

export function onCanvas(m:PixelModel,p:Point):Point {
  return {x:clamp(p.x,m.width-1),y:clamp(p.y,m.height-1)};
}

// Keep the committed layer intact during capture, including when input is
// cancelled by Escape, switching tabs or losing the window.
export class Stroke {
  readonly data?:Uint32Array;
  readonly tool:Tool;
  selection?:Region;
  angle=0;
  private readonly clip?:Clip;
  private readonly ink:number;
  private readonly stamp?:Plot;
  private readonly undoStamp?:number[];
  private started=false;
  private previous:Point;
  private corner?:Point;
  constructor(readonly model:PixelModel,readonly start:Point,readonly secondary:boolean,readonly duplicate:boolean,readonly grip?:string) {
    const m=model;
    this.previous=start;
    this.selection=m.selection;
    this.tool=grip||m.tool==='select'&&m.selection&&inside(m.selection,start.x,start.y)?'move':m.tool;
    this.ink=color(secondary?m.background:m.foreground);
    if(this.tool==='select')return;
    this.data=m.layer.data.slice();
    if(this.tool==='move')this.clip=extract(m.layer.data,m.width,m.area);
    if(m.perfect&&(this.tool==='pencil'||this.tool==='eraser'))this.undoStamp=[];
    const filled=m.filled&&(this.tool==='ellipse'||this.tool==='rectangle');
    this.stamp=brush(this.data,this.tool==='eraser'?0:this.ink,{
      width:m.width,height:m.height,size:filled?1:m.size,round:m.round,mirrorX:m.mirrorX,mirrorY:m.mirrorY,selection:this.selection,
    },this.undoStamp);
  }

  private freehand(end:Point) {
    const prior=this.undoStamp;
    line(this.previous,end,(x,y)=>{
      const b=this.previous,a=this.corner;
      if(this.started && x===b.x && y===b.y)return;
      // Undo just the last dab at a stair-step corner. Its saved pixels
      // include previous passes of the same stroke and overlapping mirrors.
      if(prior&&a&&Math.abs(a.x-x)===1&&Math.abs(a.y-y)===1&&
        (a.x===b.x&&b.y===y || a.y===b.y&&b.x===x)){
        for(let i=0;i<prior.length;i+=2)this.data![prior[i]]=prior[i+1];
      }else if(this.started)this.corner=b;
      if(prior)prior.length=0;
      this.started=true;
      this.previous={x,y};
      this.stamp!(x,y);
    });
  }

  update(point:Point,shift:boolean) {
    const m=this.model,kind=this.tool,base=m.layer.data,a=this.start,next=this.data;
    let b=onCanvas(m,point);
    if(kind==='select') {
      if(shift)b=onCanvas(m,constrain(a,b,false));
      this.selection=bounds(a,b);
    } else if(next) {
      if(kind==='pencil'||kind==='eraser')return this.freehand(b);
      if(this.grip==='rotate'&&this.clip){
        const angle=rotationAngle(this.clip,a,point,shift);
        if(this.angle===angle)return;
        this.angle=angle;
        next.set(base);
        this.selection=rotateInto(next,m,this.clip,angle);
        if(!this.selection){next.set(base);this.selection=m.selection;}
        return;
      }
      next.set(base);
      if(kind==='move'&&this.clip) {
        if(a.x===point.x&&a.y===point.y){this.selection=m.selection;return;}
        const area=m.area;
        if(!this.duplicate)fill(next,m.width,area,0);
        const dx=point.x-a.x,dy=point.y-a.y;
        if(this.grip){
          const west=this.grip.endsWith('w'),north=this.grip.startsWith('n');
          const right=area.x+area.width-1,bottom=area.y+area.height-1;
          const anchor={x:west?right:area.x,y:north?bottom:area.y};
          const x=west?Math.min(right,area.x+dx):Math.max(area.x,right+dx);
          const y=north?Math.min(bottom,area.y+dy):Math.max(area.y,bottom+dy);
          const rect=bounds(anchor,onCanvas(m,{x,y}));
          const resized=scale(this.clip,rect);
          this.selection=place(next,m,resized,rect.x,rect.y);
          return;
        }
        const x=area.x+(shift&&Math.abs(dx)<Math.abs(dy)?0:dx);
        const y=area.y+(shift&&Math.abs(dx)>=Math.abs(dy)?0:dy);
        this.selection=place(next,m,this.clip,x,y);
        if(!this.selection){next.set(base);this.selection=m.selection;}
      } else if(kind==='gradient') {
        gradient(next,m.width,m.area,a,shift?constrain(a,b,true):b,this.ink,color(this.secondary?m.foreground:m.background));
      } else if(kind==='line'||kind==='rectangle'||kind==='ellipse') {
        shape(kind,a,shift?constrain(a,b,kind==='line'):b,m.filled,this.stamp!);
      }
    }
  }
  finish() {
    const m=this.model;
    if(this.tool==='select')m.selection=this.selection;
    else if(this.data){
      const inks=this.tool==='eraser'||this.tool==='move'?undefined:
        this.tool==='gradient'?[m.foreground,m.background]:[this.secondary?m.background:m.foreground];
      m.commit(this.data,this.selection,inks);
    }
  }
}

export function border(area:Region):string {
  const {width:w,height:h,mask}=area;
  if(!mask)return 'M0 0H'+w+'V'+h+'H0Z';
  const lines:string[]=[];
  // Group consecutive horizontal and vertical boundary pixels into segments.
  function edges(major:number,minor:number,transpose:boolean) {
    const at=(x:number,y:number)=>y>=0&&y<minor&&!!mask![transpose?x*w+y:y*w+x];
    for(let j=0;j<=minor;j++)for(let i=0;i<major;){
      if(at(i,j)===at(i,j-1)){i++;continue;}
      const start=i++;
      while(i<major&&at(i,j)!==at(i,j-1))i++;
      lines.push(transpose?'M'+j+' '+start+'V'+i:'M'+start+' '+j+'H'+i);
      if(lines.length>32768)return false;
    }
    return true;
  }
  return edges(w,h,false)&&edges(h,w,true)?lines.join(''):border(full(area));
}
