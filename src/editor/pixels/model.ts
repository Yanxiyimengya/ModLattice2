import {
  color, extract, fill, full, over, place, rotateInto, transform,
  type Clip, type Point, type Region, type Shape, type Transform,
} from './raster';
import { imageColors, PixelPreferences } from './palette';

export type Tool = Shape|'select'|'wand'|'move'|'pencil'|'eraser'|'picker'|'bucket'|'gradient'|'pan';
export type Layer = {id:number; data:Uint32Array; visible:boolean; opacity:number};
export type Clipboard = {clip?:Clip};
type Step = {before:number; after:number; bytes:number; apply:(forward:boolean)=>void};
const budget=64*1024*1024;
export type LayerAction = 'add'|'duplicate'|'remove'|'up'|'down'|'merge';

function blend(out:Uint32Array,layer:Layer) {
  if(!layer.visible || !layer.opacity)return;
  for(let i=0;i<out.length;i++)out[i]=over(out[i],layer.data[i],layer.opacity);
}

// A shallow-reactive model belongs to the open file, not a dock panel.
// Only committed strokes change the revision. Previews never reach a save.
export class PixelModel {
  tool:Tool='select';
  foreground='#20242AFF';
  background='#FFFFFFFF';
  size=1;
  round=false;
  get perfect(){return this.preferences.perfect;}
  set perfect(value:boolean){this.preferences.perfect=value;}
  filled=false;
  tolerance=0;
  contiguous=true;
  mirrorX=false;
  mirrorY=false;
  grid=false;
  camera?:Point & {zoom:number};
  selection?:Region;
  layers:Layer[];
  active=0;
  cursor?:Point;
  busy=false;
  private serial=1;
  private previous:Step[]=[];
  private future:Step[]=[];
  private total=0;
  private nextVersion=0;
  version=0;
  saved=0;
  constructor(readonly width:number,readonly height:number,rgba:Uint8Array,readonly clipboard:Clipboard,
    private readonly changed:()=>void,private readonly blocked:()=>boolean,readonly preferences=new PixelPreferences()) {
    if(rgba.length!==width*height*4)throw new RangeError('RGBA dimensions');
    const bytes=rgba.byteOffset%4 ? rgba.slice() : rgba;
    this.layers=[{id:1,data:new Uint32Array(bytes.buffer,bytes.byteOffset,width*height),opacity:100,visible:true}];
  }
  get layer(){return this.layers[this.active];}
  get locked(){return this.blocked()||this.busy;}
  get drawable(){return !this.locked&&this.layer.visible;}
  get canUndo(){return !this.locked&&!!this.previous.length;}
  get canRedo(){return !this.locked&&!!this.future.length;}
  get canAdd(){return this.layers.length<32&&(this.layers.length+1)*this.layer.data.byteLength<=128*1024*1024;}
  get dirty(){return this.version!==this.saved;}
  get area(){return this.selection??full(this);}
  get palette(){return imageColors(this.composite());}
  swap(){[this.foreground,this.background]=[this.background,this.foreground];}
  composite(preview?:Uint32Array) {
    let out:Uint32Array|undefined,borrowed=false;
    for(const [index,layer] of this.layers.entries()) {
      if(!layer.visible || layer.opacity===0)continue;
      const data=index===this.active&&preview?preview:layer.data;
      if(!out&&layer.opacity===100){out=data;borrowed=true;continue;}
      if(!out)out=new Uint32Array(data.length);
      else if(borrowed){out=out.slice();borrowed=false;}
      blend(out,{...layer,data});
    }
    return out??new Uint32Array(this.width*this.height);
  }
  private record(bytes:number,apply:Step['apply']) {
    const step={bytes,apply,before:this.version,after:++this.nextVersion};
    this.future=[];
    apply(true);
    this.version=step.after;
    const prev=[...this.previous,step];
    this.total+=bytes;
    while(prev.length>1 && (this.total>budget || prev.length>100))this.total-=prev.shift()!.bytes;
    this.previous=prev;
    this.changed();
  }
  history(redo:boolean) {
    if(redo?!this.canRedo:!this.canUndo)return;
    const step=(redo?this.future:this.previous).at(-1)!;
    this.previous=redo?[...this.previous,step]:this.previous.slice(0,-1);
    this.future=redo?this.future.slice(0,-1):[...this.future,step];
    this.total+=redo?step.bytes:-step.bytes;
    step.apply(redo);
    this.version=redo?step.after:step.before;
    this.changed();
  }
  // Undo and redo swap the same rectangle with the live layer. A single
  // changed pixel on a large texture does not retain a full-frame snapshot.
  commit(next:Uint32Array,selection=this.selection,inks?:string[]) {
    if(!this.drawable)return;
    const active=this.active, src=this.layer.data, w=this.width;
    let left=w,right=-1,top=this.height,bottom=-1;
    for(let i=0;i<src.length;i++)if(src[i]!==next[i]){
      const x=i%w,y=Math.floor(i/w);
      left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=y;
    }
    const old=this.selection;
    if(right<0){this.selection=selection;return;}
    if(inks)this.preferences.used(...inks);
    const patch=extract(next,w,{x:left,y:top,width:right-left+1,height:bottom-top+1}).data;
    this.record(patch.byteLength,forward=>{
      let j=0;
      for(let y=top;y<=bottom;y++)for(let x=left;x<=right;x++){
        const i=y*w+x,tmp=src[i];
        src[i]=patch[j];patch[j++]=tmp;
      }
      // Publish the changed layer to thumbnail and palette consumers without
      // deep observation of pixel buffers or redrawing unrelated thumbnails.
      this.layers=this.layers.map((layer,i)=>i===active?{...layer}:layer);
      this.active=active;
      if(selection!==old)this.selection=forward?selection:old;
    });
  }
  private stack(layers:Layer[],active:number,bytes=0) {
    const before=this.layers, index=this.active;
    this.record(bytes,forward=>{
      this.layers=forward?layers:before;
      this.active=forward?active:index;
    });
  }
  update(index:number,settings:Partial<Pick<Layer,'visible'|'opacity'>>) {
    if(this.locked)return;
    const layers=this.layers.slice(),layer=layers[index];
    const next={...layer,...settings};
    if(next.opacity===layer.opacity&&next.visible===layer.visible)return;
    layers[index]=next;
    this.stack(layers,this.active);
  }
  layerAction(action:LayerAction) {
    if(this.locked)return;
    const layers=this.layers.slice(), i=this.active, current=this.layer;
    const bytes=current.data.byteLength;
    switch(action){
      case 'add':case 'duplicate': {
        if(!this.canAdd)return;
        const data=action==='add'?new Uint32Array(current.data.length):current.data.slice();
        layers.splice(i+1,0,{id:++this.serial,visible:true,opacity:action==='add'?100:current.opacity,data});
        return this.stack(layers,i+1,bytes);
      }
      case 'remove':
        if(layers.length===1)return;
        layers.splice(i,1);
        return this.stack(layers,Math.min(i,layers.length-1),bytes);
      case 'up':case 'down': {
        const j=i+(action==='up'?1:-1);
        if(!layers[j])return;
        [layers[i],layers[j]]=[layers[j],layers[i]];
        return this.stack(layers,j);
      }
      case 'merge': {
        if(i===0||!current.visible||!layers[i-1].visible)return;
        const data=new Uint32Array(current.data.length);
        blend(data,layers[i-1]);blend(data,current);
        layers.splice(i-1,2,{...layers[i-1],opacity:100,data});
        return this.stack(layers,i-1,bytes*2);
      }
    }
  }
  move(dx:number,dy:number) {
    if(!this.drawable)return;
    const area=this.area,next=this.layer.data.slice(),clip=extract(next,this.width,area);
    fill(next,this.width,area,0);
    const region=place(next,this,clip,area.x+dx,area.y+dy);
    if(region)this.commit(next,region);
  }
  transform(kind:Transform) {
    if(!this.drawable)return;
    if(kind==='rotate')return this.rotate(90);
    const area=this.area,next=this.layer.data.slice(),clip=transform(extract(next,this.width,area),kind);
    const x=area.x+Math.floor((area.width-clip.width)/2),y=area.y+Math.floor((area.height-clip.height)/2);
    fill(next,this.width,area,0);
    const region=place(next,this,clip,x,y);
    this.commit(next,this.selection?region:undefined);
  }
  rotate(degrees:number) {
    if(!this.drawable||!Number.isFinite(degrees)||degrees%360===0)return;
    const next=this.layer.data.slice(),clip=extract(this.layer.data,this.width,this.area);
    const region=rotateInto(next,this,clip,degrees);
    if(region)this.commit(next,this.selection?region:undefined);
  }
  command(id:string) {
    if(this.busy)return;
    if(id==='undo'||id==='redo')return this.history(id==='redo');
    if(id==='selectAll'){this.selection=full(this);this.tool='select';return;}
    if(id==='deselect'){this.selection=undefined;return;}
    if(id==='copy'||id==='cut')this.clipboard.clip=extract(this.layer.data,this.width,this.area);
    if(!this.drawable)return;
    if(id==='cut'||id==='delete'||id==='fill'){
      const next=this.layer.data.slice();
      fill(next,this.width,this.area,id==='fill'?color(this.foreground):0);
      return this.commit(next,this.selection,id==='fill'?[this.foreground]:undefined);
    }
    if(id==='paste'&&this.clipboard.clip) {
      const next=this.layer.data.slice(), clip=this.clipboard.clip;
      const x=this.selection?.x??(clip.x+clip.width<=this.width?clip.x:0);
      const y=this.selection?.y??(clip.y+clip.height<=this.height?clip.y:0);
      const region=place(next,this,clip,x,y);
      this.commit(next,region);
      this.tool='move';
    }
  }
}
