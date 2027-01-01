// Bedrock Samples only. Store catalog keys and the versions that contain them.
// This never fetches the referenced resources or copies event definitions.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import jsonc from 'jsonc-parser';

const root=fileURLToPath(new URL('..',import.meta.url));
const read=file=>JSON.parse(fs.readFileSync(path.join(root,file),'utf8'));
const releases=read('electron/platforms/bedrock/compatibility/releases.json');
const pins=read('scripts/bedrock-sources.json').bedrock;
const files=['sounds/sound_definitions','sounds/music_definitions','texts/languages','texts/language_names','sounds','textures/terrain_texture','blocks']
  .map(name=>'resource_pack/'+name+'.json');
const kinds={sound:new Map(),namedSound:new Map(),musicDefinitions:new Map(),locale:new Map(),texturePath:new Map(),
  blockSound:new Map(),terrain:new Map(),blockEvent:new Map()};
const versions=Object.keys(releases);
for (const [index,version] of versions.entries()) {
  const sample=releases[version].sample;
  const cwd=path.join(root,'.cache/native-research/samples',sample);
  // Keep pack-relative names with their exact suffix and case. Do not copy
  // binaries, or treat a matching filename elsewhere as the same texture.
  const texturePaths=execFileSync('git',['-c','core.quotePath=false','ls-tree','-r','--name-only',pins[sample],'--','resource_pack/textures/'],
    {cwd,encoding:'utf8',maxBuffer:8_388_608,env:{...process.env,GIT_NO_LAZY_FETCH:'1',GIT_OPTIONAL_LOCKS:'0'}})
    .split('\n').filter(file=>/^resource_pack\/textures\/.+\.(png|tga)$/i.test(file)).map(file=>file.slice('resource_pack/'.length));
  assert.ok(texturePaths.length>1000 && texturePaths.includes('textures/blocks/log_birch.png'),sample);
  for (const file of texturePaths) kinds.texturePath.set(file,(kinds.texturePath.get(file)??[]).concat(index));
  const tree=execFileSync('git',['ls-tree','-r',pins[sample],'--',...files],
    {cwd,encoding:'utf8',env:{...process.env,GIT_NO_LAZY_FETCH:'1',GIT_OPTIONAL_LOCKS:'0'}});
  const hashes=new Map(tree.trim().split('\n').map(line=>{
    const [head,file]=line.split('\t');
    return [file,head.split(' ')[2]];
  }));
  const [sounds,music,locales,names,bindings,terrain,blocks]=files.map(file=>{
    const bytes=fs.readFileSync(path.join(cwd,file));
    assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),hashes.get(file),file);
    const errors=[];
    const doc=jsonc.parse(bytes.toString('utf8').replace(/^\uFEFF/,''),errors,{allowTrailingComma:false});
    assert.deepEqual(errors,[],sample+'/'+file);
    return doc;
  });
  const events=sounds.sound_definitions;
  const named=bindings.individual_named_sounds?.sounds??{};
  const groups=bindings.block_sounds;
  const blockEvents=[...new Set(Object.values(groups).flatMap(row=>Object.keys(row.events)))];
  const absent=Object.values(blocks).map(row=>row?.sound).filter(name=>name && !Object.hasOwn(groups,name));
  assert.deepEqual([...new Set(absent)].sort(),version==='1.21.70'?['deadbush','terracotta']:[]);
  for (const row of Object.values(named)) assert(Object.hasOwn(events,row.sound));
  assert.deepEqual(new Set(locales),new Set(names.map(pair=>pair[0])));
  assert.equal(locales.length,29);
  assert.equal(names.length,locales.length);
  for (const row of Object.values(music)) {
    assert.ok(Object.hasOwn(events,row.event_name));
    assert.ok(row.min_delay>=0 && row.max_delay>=row.min_delay);
  }
  for (const [table,keys] of [[kinds.namedSound,Object.keys(named)],[kinds.sound,Object.keys(events)],
    [kinds.blockSound,Object.keys(groups)],[kinds.blockEvent,blockEvents],[kinds.terrain,Object.keys(terrain.texture_data)],
    [kinds.musicDefinitions,Object.keys(music)],[kinds.locale,locales]]) {
    assert.equal(new Set(keys).size,keys.length);
    for(const key of keys) table.set(key,(table.get(key)??[]).concat(index));
  }
  console.log(sample,Object.keys(events).length,'sound events,',Object.keys(named).length,'named sounds,',Object.keys(music).length,'music definitions,',locales.length,'locales,',texturePaths.length,'texture paths');
}
const catalogs={versions};
for (const [kind,table] of Object.entries(kinds)) {
  const groups={};
  for(const key of [...table.keys()].sort()) (groups[table.get(key).join(',')]??=[]).push(key);
  catalogs[kind]=groups;
}
const target=path.join(root,'electron/platforms/bedrock/compatibility/catalogKeys.json');
const source=JSON.stringify(catalogs)+'\n';
if (process.argv.includes('--check')) assert.equal(fs.readFileSync(target,'utf8').replaceAll('\r\n','\n'),source);
else fs.writeFileSync(target,source);
