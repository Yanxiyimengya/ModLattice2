import {join} from 'node:path';
import {lstat,readdir} from 'node:fs/promises';
import {entry,exists,makeFolder,readBytes} from '../hosts/node/files';
import {createHash} from 'node:crypto';
import {artworkSlots as slots,type ArtworkSlot as Slot,type ArtworkOrigin as Origin} from '../application/contracts';

export {slots,type Slot,type Origin};
export type {ArtworkUpdate} from '../application/contracts';
export function isOrigin(x:unknown):x is Origin {
  const o=x as Origin;
  return !!o&&typeof o.asset==='string'&&validId(o.asset)&&slots.includes(o.slot)&&Number.isSafeInteger(o.revision)
    &&typeof o.hash==='string'&&/^[a-f0-9]{64}$/.test(o.hash);
}
const sha=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
const validPart=(s:string)=>/^[a-z0-9_][a-z0-9._-]{0,126}$/i.test(s)&&!s.endsWith('.')&&!/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s);
const validId=(s:string)=>validPart(s)&&/^[a-z0-9_][a-z0-9_-]{0,62}$/.test(s);
export function requireArt(value:unknown,reason:string):asserts value {
  if(!value)throw new ArtworkError(reason);
}
export class ArtworkError extends Error {}
export async function artworkPaths(source:string) {
  const parent=join(source,'.modlattice'),root=join(parent,'artwork');
  const workspace=join(root,'workspace'),deliveries=join(root,'deliveries'),cache=join(root,'cache');
  for(const dir of [parent,root,workspace,deliveries,cache])await makeFolder(dir);
  return {root,workspace,deliveries,cache};
}
export async function listDeliveries(source:string) {
  const paths=await artworkPaths(source);
  const names=(await readdir(paths.deliveries,{withFileTypes:true}))
    .filter(d=>d.isDirectory()&&!d.isSymbolicLink()&&validPart(d.name)).map(d=>d.name)
    .sort((a,b)=>b.localeCompare(a,'en',{numeric:true}));
  return {...paths,folders:names,total:names.length};
}

export type Part={slot:Slot;name:string;hash:string;data:Buffer};
export async function readDelivery(source:string,folder:string) {
  requireArt(validPart(folder),'invalid_folder');
  let dir=join((await artworkPaths(source)).deliveries,folder);
  await entry(dir,true);
  let names=await readdir(dir);
  const loose=/^(.+)-v(\d+)$/.exec(folder);
  // Older exporters treated an image destination as a directory. Accept
  // only the exact single wrapper and a pinned, checksummed delivery inside.
  const wrapped=loose&&names.length===1&&names[0]===loose[1]+'.png'&&
    (await lstat(join(dir,names[0]))).isDirectory();
  if(wrapped){
    dir=join(dir,names[0]!);
    await entry(dir,true);
    names=await readdir(dir);
    requireArt(names.includes('delivery.json'),'invalid_manifest');
  }
  requireArt(names.length<=80&&names.every(validPart)&&new Set(names.map(n=>n.toLowerCase())).size===names.length,'invalid_files');
  const manifest=join(dir,'delivery.json');
  let asset=loose?.[1],revision=Number(loose?.[2]),format='folder';
  const expected=new Map<string,{bytes:number;sha256:string}>();
  const meta=await exists(manifest)?await readBytes(manifest,256*1024):undefined;
  if(meta){
    const m=JSON.parse(meta.toString('utf8'));
    requireArt(m&&['modlattice-artwork/1','modellattice-delivery/1'].includes(m.format)&&Array.isArray(m.files),'invalid_manifest');
    if(wrapped)requireArt(m.format==='modellattice-delivery/1'&&m.id===asset&&m.rev===revision,'delivery_revision_mismatch');
    asset=m.id;revision=m.rev;format=m.format;
    for(const f of m.files){
      requireArt(f&&typeof f.path==='string'&&names.includes(f.path)&&f.path!=='delivery.json'&&!expected.has(f.path)
        &&Number.isSafeInteger(f.bytes)&&typeof f.sha256==='string','invalid_manifest');
      expected.set(f.path,f);
    }
    requireArt(expected.size===names.length-1,'unlisted_file');
  }
  requireArt(typeof asset==='string'&&validId(asset)&&Number.isSafeInteger(revision)&&revision>=0,'expected_asset-vN');
  let remaining=64*1024*1024;
  const parts:Part[]=[],ignored:string[]=[],hashes:string[]=[];
  for(const name of names.sort()){
    if(name==='delivery.json')continue;
    const lower=name.toLowerCase();
    const slot=lower.endsWith('.geo.json')?'model':lower.endsWith('.animation.json')?'animation':
      lower.endsWith('.png')&&(!meta||name===asset+'.png'||format!=='modellattice-delivery/1')?'texture':undefined;
    const data=await readBytes(join(dir,name),Math.min(remaining,slot==='texture'?16*1024*1024:slot?4*1024*1024:remaining));
    remaining-=data.length;
    const hash=sha(data),spec=expected.get(name);
    requireArt(!spec||spec.bytes===data.length&&spec.sha256===hash,'checksum_mismatch');
    hashes.push(name+'/'+hash);
    if(!slot){ignored.push(name);continue;}
    requireArt(!parts.some(p=>p.slot===slot),'duplicate_'+slot);
    parts.push({slot,name,hash,data});
  }
  requireArt(parts.length,'no_supported_assets');
  const fingerprint=sha(Buffer.from(JSON.stringify([folder,asset,revision,meta&&sha(meta),hashes])));
  return {asset,revision,folder,format,fingerprint,parts,ignored};
}
