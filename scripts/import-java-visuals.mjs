// Import only local visual data. Never load client code or modify the launcher installation.
import fs from 'node:fs';
import path from 'node:path';
import {homedir} from 'node:os';
import {createHash,randomUUID} from 'node:crypto';
import {unzipSync,zipSync} from 'fflate';
import assert from 'node:assert/strict';
const [id,jar]=process.argv.slice(2);
assert(/^[\d][a-z0-9.-]{1,60}$/.test(id),'Expected an installed vanilla version ID');
const folder=path.join(process.env.APPDATA||homedir(),'.minecraft','versions',id);
const meta=JSON.parse(fs.readFileSync(path.join(folder,id+'.json'),'utf8').replace(/^\uFEFF/,''));
const source=meta.downloads.client;
assert.equal(meta.id,id);
const file=jar||path.join(folder,id+'.jar');
assert(fs.statSync(file).size===source.size&&source.size<=96<<20);
const bytes=fs.readFileSync(file);
assert.equal(createHash('sha1').update(bytes).digest('hex'),source.sha1);
const base='assets/minecraft/';
let remaining=64<<20;
const rows=unzipSync(bytes,{filter:f=>{
  const key=f.name.slice(base.length);
  if(!f.name.startsWith(base)||f.originalSize>128<<10||!f.originalSize)return false;
  if(!/^(?:(?:items|blockstates|models\/(?:item|block))\/[a-z0-9_]+\.json|textures\/(?:block|item|entity\/(?:chest|shulker|skeleton|zombie|player\/wide|creeper|piglin|enderdragon|copper_golem|decorated_pot|shield|banner)|environment(?:\/celestial(?:\/moon)?)?|misc|gui\/sprites\/(?:hud|container(?:\/slot)?))\/[a-z0-9_]+\.png)$/.test(key))return false;
  assert((remaining-=f.originalSize)>=0);
  return true;
}});
for(const key of ['blockstates/repeater.json','textures/entity/shulker/shulker.png','items/redstone.json','models/block/comparator.json'])assert(rows[base+key]);
const root=path.join(process.env.LOCALAPPDATA||path.join(homedir(),'.cache'),'ModLattice2','references');
const name='java-'+source.sha1+'-1',dest=path.join(root,name);
fs.mkdirSync(root,{recursive:true});
const inventory={},counts={};
for(const [k,b] of Object.entries(rows)){
  const group=k.slice(base.length).split('/')[0];
  counts[group]=(counts[group]||0)+1;
  if(group!=='blockstates')inventory[k]=b;
}
const info=JSON.stringify({version:id,sha1:source.sha1,counts},null,2);
if(!fs.existsSync(dest)){
  const stage=fs.mkdtempSync(path.join(root,'import-'));
  // The inventory worker reads a single compact file. World textures and model
  // definitions are opened lazily by the scene worker, one palette at a time.
  fs.writeFileSync(path.join(stage,'inventory.zip'),zipSync(inventory,{level:0}));
  for(const [key,data] of Object.entries(rows)){
    if(key.startsWith(base+'textures/item/'))continue;
    const target=path.join(stage,'resources',key);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.writeFileSync(target,data,{flag:'wx'});
  }
  fs.writeFileSync(path.join(stage,'source.json'),info);
  fs.renameSync(stage,dest);
}
assert.equal(fs.readFileSync(path.join(dest,'source.json'),'utf8'),info);
const temp=path.join(root,randomUUID()+'.tmp');
fs.writeFileSync(temp,name,{flag:'wx'});
fs.renameSync(temp,path.join(root,'active-java'));
console.log(dest,info);

