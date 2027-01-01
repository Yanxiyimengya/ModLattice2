// Join the registry to the pinned packs, retaining the source key for audit.
// Never accept a language match as evidence of block or state availability.
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const releases=require('../electron/platforms/bedrock/compatibility/releases.json');
const pins=require('./bedrock-sources.json').bedrock;
const entries={},keys=new Map(),profiles={},names=[],ids=new Map();
for(const [version,{sample}] of Object.entries(releases).reverse()){
  const cwd='.cache/native-research/samples/'+sample;
  const paths=['metadata/vanilladata_modules/mojang-blocks.json',...['zh_CN','en_US'].map(k=>'resource_pack/texts/'+k+'.lang')];
  const tree=execFileSync('git',['ls-tree','-r',pins[sample],'--',...paths],{cwd,encoding:'utf8',windowsHide:true});
  const read=path=>{
    const bytes=fs.readFileSync(cwd+'/'+path);
    assert(tree.includes(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex')+'\t'+path),sample+'/'+path);
    return bytes.toString('utf8').replace(/^\uFEFF/,'');
  };
  const lang=paths.slice(1).map(path=>new Map(read(path).split(/\r?\n/).flatMap(line=>{
    const m=line.match(/^((?:tile|item)\..+?\.name)=([^\t#]+)/);
    return m?[[m[1],m[2].trim()]]:[];
  })));
  const rows=JSON.parse(read(paths[0])).data_items;
  const profile=profiles[version]=[];
  for(const {name,serialization_id:key} of rows){
    const id=name.slice(10);
    if(!keys.has(id))keys.set(id,new Set());
    if(key)keys.get(id).add(key);
    const alias=id.replace(/^lit_|^unpowered_|^powered_/,'').replace('double_','').replace('_wall_fan','_fan')
      .replace(/_(?:wall|standing)_sign$/,'_sign').replace(/^darkoak_/,'dark_oak_');
    const wood=id.split('_planks')[0].replace('dark_oak','big_oak');
    const alt={oak_fence:'fence',seagrass:'seagrass.seagrass',wall_sign:'standing_sign',wall_banner:'standing_banner',
      daylight_detector_inverted:'daylight_detector',stone_block_slab:'stone_slab',double_stone_block_slab:'double_stone_slab'};
    const candidates=[...keys.get(id),'tile.'+id,'item.'+id,
      'tile.'+id.replace(/_(\w)/g,(_,c)=>c.toUpperCase()),...Array.from(keys.get(id),k=>k.replace(/^tile\./,'item.')),
      'tile.'+(alt[id]??''),...(id.endsWith('_planks')?['tile.planks.'+wood]:[]),
      ...keys.get(alias)??[],'tile.'+alias,'item.'+alias];
    const found=candidates.map(k=>k+'.name').find(k=>lang.every(l=>l.get(k)&&!l.get(k).includes('%')));
    const values=found?[found,...lang.map(l=>l.get(found))]:undefined;
    if(!values)continue;
    const sig=JSON.stringify([id,...values]);
    if(!ids.has(sig))ids.set(sig,names.push([id,...values])-1);
    profile.push(ids.get(sig));
    entries[id]=values;
  }
  console.log(version,profile.length,'/',rows.length);
}
const file='electron/platforms/bedrock/compatibility/vanillaLabels.json',output=JSON.stringify({profiles,names})+'\n';
if(process.argv.includes('--check'))assert.equal(fs.readFileSync(file,'utf8'),output);
else fs.writeFileSync(file,output);
