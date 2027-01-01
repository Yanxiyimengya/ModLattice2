// Regenerate from the official Bedrock sample tags pinned in releases.json.
// Accept <root>/<sample without v>/{metadata/doc_modules/molang.json,documentation/Molang.html}
// or their extracted <sample>.json and <sample>.html files. Keep only public symbol names.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const base=path.dirname(fileURLToPath(import.meta.url));
const read=file=>fs.readFileSync(file,'utf8');
const versions=JSON.parse(read(path.join(base,'../electron/platforms/bedrock/compatibility/releases.json')));
const dir=process.argv[2] ?? process.env.MODLATTICE_COMPAT_SAMPLES;
if (!dir) throw new Error('Expected a sample directory');
const namesByTarget={};
for (const [version,{sample}] of Object.entries(versions)) {
  const id=sample.slice(1);
  const file=[id+'.json',id+'.html',id+'/metadata/doc_modules/molang.json',id+'/documentation/Molang.html']
    .map(f=>path.join(dir,f)).find(f=>fs.existsSync(f));
  if (!file) throw new Error('Missing Molang documentation for '+id);
  const names=new Set();
  const add=value=>{
    const name=value?.replace(/\x60/g,'').trim().match(/^(?:math|query)\.\w+/i)?.[0].toLowerCase();
    if (name && !['math.function_name','query.function_name','query.moo'].includes(name)) names.add(name);
  };
  if (file.endsWith('.html')) {
    for (const m of read(file).matchAll(/<td[^>]*>\s*(?:<[^>]+>)*([^<]+)<\/td>/gi)) add(m[1]);
  } else {
    function visit(row) {add(row.name);row.nodes?.forEach(visit);}
    visit(JSON.parse(read(file)));
  }
  if (names.size<300 || !['query.anim_time','math.sin','math.clamp'].every(k=>names.has(k)))
    throw new Error('Unexpected documentation structure '+file);
  namesByTarget[version]=names;
  console.log(sample,names.size);
}
const sets=Object.values(namesByTarget);
const common=[...sets[0]].filter(name=>sets.every(s=>s.has(name))).sort();
const added=Object.fromEntries(Object.entries(namesByTarget).map(([ver,set])=>[ver,[...set].filter(n=>!common.includes(n)).sort()]));
const result=JSON.stringify({common,added},null,2)+'\n';
const out=path.join(base,'../electron/platforms/bedrock/compatibility/molang-symbols.json');
if (process.argv.includes('--check')) {
  if (read(out).replaceAll('\r\n','\n')!==result) throw new Error('Molang catalog mismatch');
} else fs.writeFileSync(out,result);
