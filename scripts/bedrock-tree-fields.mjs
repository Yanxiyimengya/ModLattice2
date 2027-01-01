// Derive field names, value shapes and bounds from the Features.html in each
// exact Samples release. No sample contents or prose enter the runtime table.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const root=fileURLToPath(new URL('..',import.meta.url));
const read=name=>JSON.parse(fs.readFileSync(path.join(root,name),'utf8'));
const tags=read('electron/platforms/bedrock/compatibility/releases.json');
const pins=read('scripts/bedrock-sources.json').bedrock;
const schemas={};
const docs='documentation/Features.html';
function fields(version,sample) {
  const cwd=path.join(root,'.cache/native-research/samples',sample);
  const raw=fs.readFileSync(path.join(cwd,docs));
  const expected=execFileSync('git',['rev-parse',pins[sample]+':'+docs],{cwd,encoding:'utf8',windowsHide:true,
    env:{...process.env,GIT_NO_LAZY_FETCH:'1',GIT_OPTIONAL_LOCKS:'0'}}).trim();
  assert.equal(createHash('sha1').update('blob '+raw.length+'\0').update(raw).digest('hex'),expected,sample);
  const body=raw.toString().split('complete feature schema')[1]?.match(/<textarea [^>]+>([\s\S]*?)<\/textarea>/)?.[1]
    .split('      object "minecraft:tree_feature"')[1]?.split(/\r?\n      object "minecraft:/)[0];
  assert.ok(body,'missing tree schema for '+version);
  const result=[],stack=[result];
  for(const row of body.split(/\r?\n/)) {
    const line=row.split('//')[0].trimEnd();
    if (!line.includes('"')) continue;
    const [,indent,kind='',name,rest]=line.match(/^( *)(?:(\w+) )?"([^"]+)"(.*)$/)??[];
    assert(name,line);
    const depth=Math.floor((indent.length-10)/4);
    assert(stack[depth] && [0,1].includes((indent.length-10)%4),line);
    const key=name==='<any array element>'?'*':name;
    const node={key,type:kind,children:[]};
    if (!rest.includes(': opt')) node.required=true;
    const constraint=rest.replace(' : opt','').trim();
    const range=constraint.match(/^<([\d.]+)-([\d.*]+)>$/);
    if (range) {
      node.min=Number(range[1]);
      if (range[2]!=='*') node.max=Number(range[2]);
    } else if (constraint==='[1,*]') node.minItems=1;
    else if (constraint==='[2]') node.size=2;
    else if (kind==='enumerated_value') node.choices=JSON.parse('['+constraint.slice(1,-1)+']');
    else assert(!constraint,line);
    stack[depth].push(node);
    stack.length=depth+1;
    stack.push(node.children);
  }
  assert(result.some(r=>r.key==='trunk') && result.some(r=>r.key==='mangrove_roots'),version);
  return result.filter(r=>r.key!=='description');
}
for (const [version,{sample}] of Object.entries(tags)) schemas[version]=fields(version,sample);
// Earlier output omits the int_range type name. Compare the complete field
// tree against the first typed release and require every path to match.
function annotate(rows,reference) {
  assert.equal(rows.length,reference.length);
  rows.forEach((node,i)=>{
    const ref=reference[i];
    const {type:old,children,...details}=node;
    const {type:next,children:sub,...expected}=ref;
    assert.deepEqual(details,expected);
    if (old!==next) {
      assert.equal(old,'');
      assert.equal(next,'int_range');
      node.type=next;
    }
    annotate(children,sub);
  });
}
const table=[],lookup=new Map(),profiles={};
const types={int:'integer',float:'decimal',int_range:'intRange',bool:'boolean',object:'object',array:'array',
  chance_information:'chance',enumerated_value:'choice',feature_reference:'feature'};
function intern(node) {
  const {children,type,key,...spec}=node;
  if (!type) assert(['*','[0..0]','block'].includes(key)||key.endsWith('_block'),key);
  const kind=type?types[type]:'block';
  assert(kind,key+' '+type);
  const entry={key,type:kind,...spec,...children.length?{children:children.map(intern)}:{}};
  const code=JSON.stringify(entry);
  if (!lookup.has(code)) lookup.set(code,table.push(entry)-1);
  return lookup.get(code);
}
for (const [version,rows] of Object.entries(schemas)) {
  if (!rows.some(r=>r.key==='trunk'&&r.children.some(c=>c.type==='int_range')))
    annotate(rows,schemas['1.21.80']);
  profiles[version]=rows.map(intern);
}
const targets=Object.entries(profiles).map(([key,items])=>'    '+JSON.stringify(key)+': '+JSON.stringify(items));
const out='{\n  "profiles": {\n'+targets.join(',\n')+'\n  },\n  "fields": [\n    '+table.map(v=>JSON.stringify(v)).join(',\n    ')+'\n  ]\n}\n';
const file=path.join(root,'electron/platforms/bedrock/compatibility/treeFields.json');
if (process.argv.includes('--check')) assert.equal(fs.readFileSync(file,'utf8').replaceAll('\r\n','\n'),out,'Regenerate tree fields');
else fs.writeFileSync(file,out);
console.log('Tree fields',Object.keys(profiles).length,'releases,',table.length,'distinct field definitions,',
  new Set(Object.values(profiles).map(v=>v.join(','))).size,'layouts');
