// Prepare a read-only, version-pinned subset of Mojang's and Microsoft's examples.
// Default is strictly offline. Only --fetch may initialize a new cache or request
// missing blobs. Existing files are verified, never reset, updated or overwritten.
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import jsonc from 'jsonc-parser';

const project=fileURLToPath(new URL('..',import.meta.url));
const read=p=>fs.readFileSync(p,'utf8').replace(/^\uFEFF/,'');
const pins=JSON.parse(read(path.join(project,'scripts/bedrock-sources.json')));
const releases=JSON.parse(read(path.join(project,'electron/platforms/bedrock/compatibility/releases.json')));
// Keep the offline sample set and the explicit profiles in chronological order.
assert.deepEqual(Object.values(releases).map(r=>r.sample),Object.keys(pins.bedrock));
const args=process.argv.slice(2);
const online=args.includes('--fetch');
const ui=args.includes('--ui');
const filter=args.find(x=>x.startsWith('--sample='))?.slice(9);
// A release can be researched before its target profile exists. Never add
// candidate contents to the application's enabled versions automatically.
const candidate=args.find(x=>x.startsWith('--candidate='))?.slice(12);
const cache=args.find(x=>x.startsWith('--cache='))?.slice(8) ?? 'native-research';
assert(args.every(x=>x==='--fetch'||x==='--ui'||x==='--sample='+filter||x==='--cache='+cache||x==='--candidate='+candidate));
if (ui) assert(filter && Object.hasOwn(pins.bedrock,filter) && !candidate && cache.startsWith('ui-'),
  'UI regression requires a pinned --sample and a separate --cache=ui-… directory');
assert(!filter || filter==='creator' || Object.hasOwn(pins.bedrock,filter));
if (candidate!==undefined) {
  assert(!filter && /^v\d+\.\d+\.\d+\.\d+(?:-preview)?@[0-9a-f]{40}$/.test(candidate));
  const [tag,commit]=candidate.split('@');
  if (Object.hasOwn(pins.bedrock,tag)) assert.equal(pins.bedrock[tag],commit);
  pins.bedrock={[tag]:commit};
}
assert(/^[\w-]{1,64}$/.test(cache));
const root=path.resolve(project,'.cache',cache);
const source='https://github.com/Mojang/bedrock-samples.git';
const examples='https://github.com/microsoft/minecraft-samples.git';
const env={...process.env,GIT_TERMINAL_PROMPT:'0',GIT_NO_LAZY_FETCH:'1',GIT_OPTIONAL_LOCKS:'0'};
// Renderer reference images stay inside an optional QA cache. Never copy
// the reference pack into a user project, examples, installer or export.
const uiFiles=/^(?:resource_pack\/(?:ui\/.+\.json|textures\/ui\/.+\.(?:png|json))|version\.json|LICENSE\.md)$/;
const stock=/^(?:(?:behavior_pack|resource_pack|metadata)\/.+\.json|resource_pack\/texts\/[a-z]{2,3}_[A-Z]{2}\.lang|documentation\/.+\.html|version\.json|LICENSE\.md)$/;
const creator=/^multi-block_sample\/(?:multi_block\.mcaddon$|(?:behavior|resource)_pack\/.*\.(?:json|js|png)$)|(?:^|\/)(?:features|feature_rules|worldgen|structures|biomes|fogs|cameras|functions|dialogue|block_culling|item_catalog|atmospherics|color_grading|lighting|water|pbr|point_lights|shadows)\/.+\.(json|mcstructure|mcfunction)$/;
const info=dir=>'Missing '+dir+'. Run node scripts/bedrock-samples.mjs --fetch to prepare the sample cache.';
function git(dir,args,input,encoding='utf8') {
  return execFileSync('git',['-C',dir,...args],{input,encoding,env,windowsHide:true,maxBuffer:128*1024*1024,
    stdio:['pipe','pipe','inherit']});
}
function directory(dir) {
  if (!fs.existsSync(dir)) {
    assert(online,info(dir));
    fs.mkdirSync(dir,{recursive:true});
  }
  assert(fs.lstatSync(dir).isDirectory() && fs.realpathSync.native(dir)===path.resolve(dir),dir);
}
function repo(dir,url) {
  directory(dir);
  if (!fs.existsSync(path.join(dir,'.git'))) {
    assert(online && !fs.readdirSync(dir).length,info(dir));
    git(dir,['init','--quiet','--initial-branch=snapshot']);
    git(dir,['remote','add','origin',url]);
    for (const [key,value] of [['core.autocrlf','false'],['remote.origin.promisor','true'],['remote.origin.partialclonefilter','blob:none']])
      git(dir,['config',key,value]);
  }
  assert.equal(git(dir,['remote','get-url','origin']).trim(),url);
}
const ids=values=>values.join('\n')+'\n';
function absent(dir,values) {
  if (!values.length) return [];
  const list=git(dir,['cat-file','--batch-check=%(objectname) %(objecttype)'],ids(values));
  return list.trim().split('\n').filter(s=>s.endsWith(' missing')).map(s=>s.split(' ')[0]);
}
function fetch(dir,objects,commits=false) {
  const missing=absent(dir,[...new Set(objects)]);
  if (!missing.length) return;
  assert(online,info(dir));
  for (let i=0;i<missing.length;i+=900) {
    const group=missing.slice(i,i+900);
    console.log('Fetching',path.basename(dir),i+group.length,'/',missing.length,commits?'commits':'blobs');
    git(dir,['-c','fetch.negotiationAlgorithm=noop','fetch','--quiet','--no-auto-maintenance','--no-tags',
      '--no-write-fetch-head','--no-recurse-submodules','--filter=blob:none',...(commits?['--depth=1']:[]),'--stdin','origin'],ids(group));
  }
}
function tree(dir,rev,pattern) {
  assert.match(rev,/^[a-f0-9]{40}$/);
  assert.equal(git(dir,['rev-parse','HEAD']).trim(),rev);
  const all=new Map();
  for (const line of git(dir,['ls-tree','-rz',rev]).split('\0')) {
    const parsed=/^100(?:644|755) blob ([a-f0-9]{40})\t([^\0]+)$/.exec(line);
    if (parsed) all.set(parsed[2],parsed[1]);
  }
  const names=[...all.keys()].filter(p=>pattern.test(p));
  assert(names.length>0);
  return {dir,all,names};
}
function verify(data,sha,file) {
  const digest=createHash('sha1').update('blob '+data.byteLength+'\0').update(data).digest('hex');
  assert.equal(digest,sha,file+' differs from the pinned Git blob. The cache was left intact.');
}
function materialize({dir,all},names) {
  const missing=[];
  const folders=new Set();
  for (const file of names) {
    assert(!/[\\:\0]/.test(file) && file.split('/').every(p=>p && !p.startsWith('.')),file);
    const full=path.join(dir,file),folder=path.dirname(full);
    if (!folders.has(folder)) {directory(folder);folders.add(folder);}
    if (fs.existsSync(full)) {
      assert(fs.lstatSync(full).isFile(),file);
      verify(fs.readFileSync(full),all.get(file),full);
    } else missing.push(file);
  }
  if (!missing.length) return;
  assert(online,info(path.join(dir,missing[0])));
  fetch(dir,missing.map(f=>all.get(f)));
  for (let i=0;i<missing.length;i+=160) {
    const files=missing.slice(i,i+160);
    const output=git(dir,['cat-file','--batch'],ids(files.map(f=>all.get(f))),null);
    let offset=0;
    for (const file of files) {
      const end=output.indexOf(10,offset);
      const [sha,kind,len]=output.toString('ascii',offset,end).split(' ');
      assert.equal(sha,all.get(file));
      assert.equal(kind,'blob');
      const data=output.subarray(end+1,end+1+Number(len));
      verify(data,sha,file);
      fs.writeFileSync(path.join(dir,file),data,{flag:'wx'});
      offset=end+2+data.length;
    }
    assert.equal(offset,output.length);
  }
}
function images({dir,all,names}) {
  const paths=new Set();
  const collect=name=>{
    const p=path.posix.normalize(name);
    if (!p.startsWith('resource_pack/textures/')) return;
    for (const candidate of /\.(?:png|tga)$/i.test(p)?[p]:[p+'.png',p+'.tga'])
      if (all.has(candidate)) paths.add(candidate);
  };
  for (const file of names) {
    if (file.endsWith('.texture_set.json')) {
      const body=JSON.parse(read(path.join(dir,file)))['minecraft:texture_set'];
      for (const value of Object.values(body)) if (typeof value==='string' && !value.startsWith('#'))
        collect(path.posix.join(path.posix.dirname(file),value));
    } else if (/^resource_pack\/textures\/(?:terrain|item)_texture\.json$/.test(file) ||
        /^resource_pack\/attachables\/(?:bow|crossbow\.entity)\.json$/.test(file)) {
      // The mesh previews sample alpha from these attachables. Their direct
      // texture references need not be present in the item atlas (1.20.70).
      jsonc.visit(read(path.join(dir,file)),{onLiteralValue(value) {
        if (typeof value==='string' && value.startsWith(file.includes('/attachables/')?'textures/items/':'textures/'))
          collect('resource_pack/'+value);
      }});
    }
  }
  return [...paths].sort();
}
function checkSamples() {
  directory(root);
  if (filter!=='creator') {
    const objects=path.join(root,'stock');
    const folders=path.join(root,'samples');
    directory(folders);
    const samples=Object.entries(pins.bedrock).filter(([tag])=>!filter || tag===filter);
    if (online) {
      repo(objects,source);
      fetch(objects,samples.map(([,sha])=>sha),true);
    }
    for (const [tag,sha] of samples) {
      assert.match(tag,/^v[.\d]+(?:-preview)?$/);
      const dir=path.join(folders,tag);
      if (!fs.existsSync(dir)) {
        assert(online,info(dir));
        git(objects,['worktree','add','--quiet','--no-checkout','--detach',dir,sha]);
      }
      directory(dir);
      assert.equal(git(dir,['remote','get-url','origin']).trim(),source);
      const sample=tree(dir,sha,ui?uiFiles:stock);
      materialize(sample,sample.names);
      const reported=JSON.parse(read(path.join(dir,'version.json'))).latest.version;
      // Mojang tags 1.26.40.5 as v1.26.40.05. Compare every numeric field.
      assert.match(reported,/^\d+\.\d+\.\d+\.\d+$/);
      assert.deepEqual(reported.split('.').map(Number),tag.slice(1).replace(/-preview$/,'').split('.').map(Number));
      const pixels=ui?[]:images(sample);
      materialize(sample,pixels);
      if(ui) {
        assert(sample.names.includes('resource_pack/ui/_ui_defs.json'));
        assert(sample.names.includes('resource_pack/textures/ui/heart.png'));
        console.log(tag,sample.names.length,'UI reference files verified',sha);
      } else console.log(tag,sample.names.length,'files and',pixels.length,'textures verified');
    }
  }
  if (!candidate && (!filter || filter==='creator')) {
    const dir=path.join(root,'creator-samples');
    repo(dir,examples);
    if (online && git(dir,['for-each-ref','--count=1']).trim()==='') {
      fetch(dir,[pins.creator],true);
      git(dir,['update-ref','HEAD',pins.creator,'0'.repeat(40)]);
    }
    const sample=tree(dir,pins.creator,creator);
    materialize(sample,sample.names);
    console.log('Microsoft Creator Samples',sample.names.length,'files verified');
  }
}
checkSamples();
