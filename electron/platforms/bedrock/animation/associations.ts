import type {Catalog} from '../bedrock';

const stem=(file:string)=>file.split('/').at(-1)!.toLowerCase().replace(/(?:\.(?:geo|animation))?\.[^.]+$/,'');
const short=(id:string)=>id.split('.').at(-1)!.toLowerCase();
function sameBatch(catalog:Catalog,a:string,b:string){
  const batch=catalog.imports[a]?.batch;
  return !!batch && batch===catalog.imports[b]?.batch;
}

// Preview suggestions never become native references. A partial skeleton is
// insufficient, even for a perfect filename match. Never break a tie by order.
export function suggestModel(catalog:Catalog,path:string,clip:string,bones:string[]){
  const required=new Set(bones);
  if(!required.size)return {};
  const names=new Set([stem(path),clip.split('.').at(-2)?.toLowerCase()]);
  const candidates:{value:string;score:number}[]=[];
  for(const entry of catalog.objects){
    if(entry.kind!=='model'||entry.issue)continue;
    for(const id of entry.geometry??[]){
      const known=new Set(entry.models?.[id]?.bones?.map(b=>b.name));
      if(![...required].every(name=>known.has(name)))continue;
      const named=names.has(stem(entry.path))||names.has(short(id));
      const batch=sameBatch(catalog,path,entry.path);
      if(required.size<3&&!(named&&batch))continue;
      candidates.push({value:entry.path+'#'+id,score:(named?2:0)+(batch?1:0)});
    }
  }
  const best=Math.max(0,...candidates.map(c=>c.score));
  const top=candidates.filter(c=>c.score===best);
  if(top.length>1)return {ambiguous:true};
  if(best>0 || required.size>=6)return {value:top[0]?.value};
  return {};
}

export function suggestTexture(catalog:Catalog,path:string,id:string){
  const names=new Set([stem(path),short(id)]);
  const matches=catalog.objects.filter(o=>o.kind==='texture'&&!o.issue&&/\.(png|tga)$/i.test(o.path)&&names.has(stem(o.path)));
  const batch=matches.filter(o=>sameBatch(catalog,path,o.path));
  const candidates=batch.length?batch:matches;
  return candidates.length===1?candidates[0].path:undefined;
}

