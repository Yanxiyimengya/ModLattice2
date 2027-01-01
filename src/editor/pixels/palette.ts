import { color, colorRamp, hex } from './raster';

export const palettes=['swatches','sampled','favorites','recent'] as const;
export type PaletteSource=typeof palettes[number];

export const swatches=[
  '17181C','303443','494C58','686D80','888D9C','ACB2C0','CDCFD3','E0E3EA','F9F9F9','FFF1D5','D1A582','815136',
  'FFA7AB','FFAD85','FFD095','FFED96','D8F78E','95EBAC','83EDDA','90DEFC','ABC4FF','C2ABFF','E9A6FF','FCA1D4',
  'E44555','F4683A','F69C37','F6CF45','8AC761','3CB878','19BDA6','31ABD6','427EDD','7857D4','B75ACC','DF5792',
  '871D40','AF3C20','A65B22','AA842B','516F32','186D47','146561','15587A','254990','423678','672C79','872656',
].map(c=>'#'+c+'FF');

export function imageColors(data:Uint32Array):string[]{
  // Count small sprites exactly. Stratified sampling avoids repeatedly
  // hitting the same column on large, power-of-two textures.
  const counts=new Map<number,number>();
  const n=Math.min(data.length,65536);
  for(let i=0;i<n;i++){
    const k=n===data.length?i:Math.floor((i+((i*40503)&65535)/65536)*data.length/n);
    const value=data[k];
    if(value>>>24)counts.set(value,(counts.get(value)??0)+1);
  }
  return [...counts].sort((a,b)=>b[1]-a[1]).slice(0,192).map(([c])=>hex(c));
}

export function byHue(items:readonly string[]){
  return items.map(ink=>{
    const n=color(ink),r=n&255,g=n>>8&255,b=n>>16&255;
    const v=Math.max(r,g,b),d=v-Math.min(r,g,b);
    const h=!d?-1:((r===v?(g-b)/d:g===v?2+(b-r)/d:4+(r-g)/d)+6)%6;
    return {ink,h,v};
  }).sort((a,b)=>a.h-b.h||a.v-b.v).map(item=>item.ink);
}

const storageKey='modlattice.pixel-tools.v1';
const limit=256;
function canonical(ink:string){return hex(color(ink));}
type StorageAccess=Pick<Storage,'getItem'|'setItem'>;

// Shared by image tabs in this workbench. Recent colors stay with the
// project session. Only an explicit palette edit or tool setting is saved.
export class PixelPreferences {
  source:PaletteSource='swatches';
  sorted=false;
  favorites:string[]=[];
  recent:string[]=[];
  private enabled=true;
  constructor(private store?:StorageAccess){
    try{
      const settings=JSON.parse(store?.getItem(storageKey)??'{}');
      if(typeof settings.perfect==='boolean')this.enabled=settings.perfect;
      if(Array.isArray(settings.colors)){
        const inks:string[]=settings.colors.filter((ink:unknown)=>typeof ink==='string'&&/^#[\da-f]{8}$/i.test(ink)).slice(0,limit);
        this.favorites=[...new Set(inks.map(canonical))];
      }
    }catch{/* A fresh palette is available if local preferences are corrupt. */}
  }
  private save(){
    try{this.store?.setItem(storageKey,JSON.stringify({colors:this.favorites,perfect:this.enabled}));}
    catch{/* Storage may be unavailable. Keep editing in this session. */}
  }
  get perfect(){return this.enabled;}
  set perfect(value:boolean){this.enabled=value;this.save();}
  used(...inks:string[]){
    const next=new Set([...inks.map(canonical),...this.recent]);
    this.recent=[...next].slice(0,36);
  }
  ramp(from:string,to:string){return Array.from(colorRamp(color(from),color(to),8),hex);}
  canAdd(inks:string[]){return new Set([...this.favorites,...inks.map(canonical)]).size<=limit;}
  add(...inks:string[]){
    if(!this.canAdd(inks))return;
    const added=[...new Set(inks.map(canonical))];
    this.favorites=[...this.favorites.filter(ink=>!added.includes(ink)),...added];
    this.source='favorites';
    this.sorted=false;
    this.save();
  }
  remove(ink:string){
    const value=canonical(ink);
    this.favorites=this.favorites.filter(c=>c!==value);
    this.save();
  }
  move(ink:string,to:number){
    const colors=this.favorites.slice(),from=colors.indexOf(ink);
    if(this.sorted||from<0||from===to||to<0||to>=colors.length)return;
    colors.splice(from,1);
    colors.splice(to,0,ink);
    this.favorites=colors;
    this.save();
  }
}
