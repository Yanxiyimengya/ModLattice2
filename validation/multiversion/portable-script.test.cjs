const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {execFileSync}=require('node:child_process')
const {brotliDecompressSync}=require('node:zlib')
const {scriptProgram}=require('../../dist-electron/platforms/bedrock/workspace/scriptProgram')
const targets=require('../../electron/application/javaTargets.json')

// This fixture is repository code. Never evaluate a project or model-generated script in Node.
const source=`
console.log([(-1.25).toFixed(1),(2.55).toFixed(1),(32/20).toFixed(1),/glass|leaves|grass|flower|sapling|torch|carpet|sign|banner|button/.test("minecraft:grass"),/^ice|sand$/i.test("red_SAND")].join(","));
let calls=0;
const use=({source:player,itemStack,amount=2},[x,y],bonus=amount+x)=>player+itemStack+bonus+y;
console.log(use({source:"a",itemStack:"b"},[3,4]));
function fallback(){calls++;return 32;}
function range(maxDistance=fallback(),next=maxDistance+1){return [maxDistance,next];}
console.log(JSON.stringify([range(),range(0),range(undefined,0),range(null),calls]));
const matches=[{forward:3,id:"a"},{forward:1,id:"b"},{forward:3,id:"c"}];
const sorted=matches.sort((a,b)=>a.forward-b.forward);
console.log(sorted===matches && sorted.map(x=>x.id).join("")==="bac");
console.log([1,10,2,undefined].sort().join(","));
let hits=0;
function key(k){hits++;return k;}
function dispatch(spell="fire"){
  let result="";
  switch(key(spell)){
    case "air":result+="A";break;
    default:result+="D";
    case "fire":result+="F";
    case key("shield"):result+="S";break;
  }
  return result;
}
console.log([dispatch(),dispatch("air"),dispatch("water"),dispatch("shield"),hits].join(","));
function nested(){
  let out="";
  for(let i=0;i<4;i++){
    switch(i){case 0:continue;case 1:for(let j=0;j<2;j++){break;}break;case 2:out+="a";default:out+="b";}
    out+="!";
  }
  return out;
}
console.log(nested());
const captures=[];
for(let i=0,j=7;i<4;i++) {
  j--;if(i===1)continue;
  captures.push(()=>i+":"+j);
}
let shared=0;
for(;shared<2;shared++)captures.push(()=>shared);
console.log(captures.map(fn=>fn()).join(","));
async function later(n=2){
  let out="";
  for(let i=0;i<=n;i++){
    switch(i){
      case 0:continue;
      default:out+="d";break;
      case 1:out=await "a";
      case 3:out+="b";break;
    }
    out+="!";
  }
  console.log(out);
  const tasks=[];
  for(let i=0;i<3;i++){
    await i;
    if(i===1)continue;
    tasks.push(()=>i);
  }
  console.log(tasks.map(fn=>fn()).join(","));
}
later();
`
const compile=()=>scriptProgram(source,'scripts/probe.js',message=>{throw Error(message)}).body
test('shared script compiler accepts default parameters, sorting, and sync and suspended switch',()=>{
  const program=JSON.stringify(compile())
  for(const tag of ['param','switch','sort','flow'])assert.ok(program.includes('"'+tag+'"'))
})

test('core imports, identifiers and dynamic media work on both adapters',async()=>{
  const {installStorage}=require('../../dist-electron/platforms/bedrock/storage')
  const {scriptMediaIds}=require('../../dist-electron/platforms/java/scriptIds')
  const {lookupCapability}=require('../../dist-electron/application/scriptApi')
  const {analyzeScriptApi}=require('../../dist-electron/platforms/bedrock/language/mct/langcore/javascript/ScriptApiProvenance')
  const {scanScript}=require('../../dist-electron/platforms/bedrock/language/mct/langcore/javascript/ScriptCodeScan')
  const file='scripts/main.js'
  const source=`import { world as game } from "@modlattice/core";
game.afterEvents.itemUse.subscribe(e=>{
  const p=e.source;
  for(const id of ["minecraft:flame","minecraft:end_rod","minecraft:heart","demo:star"])p.dimension.spawnParticle(id,p.location);
  p.playSound("minecraft:entity.player.levelup");
  const other=undefined;other?.playSound("minecraft:entity.player.levelup");
  const custom={playSound:id=>id};
  custom.playSound("local");
  p.addEffect("minecraft:resistance",20);
});`
  const references='import {world as w} from "@modlattice/core"; const d=w.getDimension("overworld");d.spawnParticle("demo:star",pos);'
  assert.ok(analyzeScriptApi(references,scanScript(references)).isApiCall(references.indexOf('.spawnParticle')))
  const module=scriptProgram(source,'/'+file,assert.fail,'fabric',undefined,'common')
  assert.ok(JSON.stringify(module.body).includes('"world"'))
  const files={[file]:Buffer.from(source)}
  await installStorage(new Map(),files,file,'1.26.70','{}')
  assert.deepEqual(Object.keys(files),[file])
  const output=files[file].toString()
  assert.match(output,/world as game.*@minecraft\/server/)
  assert.doesNotMatch(output,/@modlattice\/core|__ml_storage/)
  const values=[],warnings=[]
  const player={dimension:{spawnParticle(id){values.push(id);if(id==='demo:star')throw Error(id)}},
    playSound(id){values.push(id)},addEffect(id){values.push(id)}}
  new Function('game','console',output.replace(/import \{[^}]*\} from "@minecraft\/server";/,''))
    ({afterEvents:{itemUse:{subscribe:fn=>fn({source:player})}}},{warn:e=>warnings.push(e)})
  assert.deepEqual(values,['minecraft:basic_flame_particle','minecraft:endrod','minecraft:heart_particle','demo:star','random.levelup','minecraft:resistance'])
  assert.equal(warnings.length,1)
  const java=scriptMediaIds('1.21.4')
  assert.equal(java.particle['minecraft:basic_flame_particle'],'minecraft:flame')
  assert.equal(java.sound['random.levelup'],'entity.player.levelup')
  assert.equal(scriptMediaIds('1.16.5').particle['minecraft:snowflake'],'minecraft:item_snowball')
  const info=lookupCapability('Dimension.spawnParticle',undefined,'@modlattice/core')
  assert.equal(info.supported,true)
  assert.ok(info.ids.includes('minecraft:flame'))
  const pack=code=>({[file]:Buffer.from('import {world} from "@modlattice/core";'+code)})
  await assert.rejects(installStorage(new Map(),pack('world.getAllPlayers()[0].addEffect("minecraft:wind_charged",20);'),file,'1.20.80','{}'))
  const native='import {world} from "@minecraft/server"; world.getDimension("overworld").spawnParticle("native:star",pos);'
  const raw={[file]:Buffer.from(native)}
  await installStorage(new Map(),raw,file,'1.26.70','{}')
  assert.equal(raw[file].toString(),native)
})

test('portable checks trace constants, helper arguments and entity components to source',()=>{
  const compile=(code,mc='1.21.4')=>scriptProgram('import {world} from "@modlattice/core";\n'+code,
    '/scripts/check.js',message=>{throw Error(message)},'forge',undefined,'common',mc,new Set(['demo:known']))
  const particle=id=>`const fx={kind:"${id}"};
function emit(d,key){d.spawnParticle(key,{x:0,y:0,z:0});}
emit(world.getDimension("overworld"),fx.kind);`
  assert.throws(()=>compile(particle('minecraft:unknown')),/L2.*particle minecraft:unknown/)
  assert.throws(()=>compile(particle('minecraft:soul_fire_flame'),'1.15.2'),/1\.15\.2.*1\.16/)
  assert.throws(()=>compile(particle('demo:missing')),/missing particle/)
  compile(particle('demo:known'))
  compile(particle('minecraft:soul_fire_flame'),'1.16.5')
  const use=body=>'world.afterEvents.itemUse.subscribe(e=>apply(e.source));function apply(p){'+body+'}'
  assert.throws(()=>compile(use('p.getComponents("x")')),/getComponents arguments/)
  assert.throws(()=>compile(use('const components=p.getComponents();components[0].addEffect("minecraft:speed",5)')),/Component.addEffect/)
  assert.throws(()=>compile(use('p.addEffect("minecraft:fire_resistant",5)')),/effect minecraft:fire_resistant/)
  assert.throws(()=>compile(use('for(const x of p.dimension.getEntities())if(x.isPlayer)return;')),/Entity.isPlayer/)
  compile('const data={isPlayer:true};console.log(data.isPlayer);')
})

// Optional for ordinary editor builds. The maintainer job runs the actual embedded
// runtime of every loader using a local JDK 21+ and Minecraft's Gson.
const gson=process.env.ML_TEST_GSON
test('each shipped Java VM matches native JS for portable control flow', {skip:!gson&&'set ML_TEST_GSON to a local Gson 2.11+ JAR'},async t=>{
  const expected=[]
  new Function('console',source)({log:value=>expected.push(String(value))})
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(expected,['-1.3,2.5,1.6,true,true','ab54','[[32,33],[0,1],[32,0],[null,1],2]','true','1,10,2,','FS,A,DFS,S,6','!ab!b!','0:6,2:4,3:3,2,2','ab!d!','0,2'])
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ml-script-test-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:3}))
  const payload=file=>JSON.parse(brotliDecompressSync(Buffer.from(require('../../electron/platforms/java/'+file+'.json').packed,'base64')))
  const current=payload('classes'),variants=payload('variants')
  const input=JSON.stringify(compile())
  const compiled=new Set()
  for(const [version,pin] of Object.entries(targets))for(const loader of Object.keys(pin.loaders)){
    const key=loader+'-'+version,dir=path.join(root,key)
    const files=version==='1.21.4'?current[loader]:variants[key]
    const pkg=pin.classic?'org.modlattice.portable':'org.modlattice.items'
    for(const [name,data] of Object.entries(files)){
      if(!/^org\/modlattice\/(items|portable)\/(Java8|ScriptVM|ScriptAsync|ScriptValues)(\$[\w$]+)?\.class$/.test(name))continue
      fs.mkdirSync(path.dirname(path.join(dir,name)),{recursive:true})
      fs.writeFileSync(path.join(dir,name),Buffer.from(data,'base64'))
    }
    const cp=[dir,root,gson].join(path.delimiter)
    if(!compiled.has(pkg)){
      const file=path.join(root,'Probe.java')
      fs.writeFileSync(file,`package ${pkg};
        import com.google.gson.JsonParser;
        public class Probe {
          public static void main(String[] args)throws Exception{
            ScriptVM vm=new ScriptVM("probe");
            vm.start(JsonParser.parseReader(new java.io.InputStreamReader(System.in,"UTF-8")).getAsJsonArray());
            for(int i=0;i<5;i++)vm.async.advance(fn->vm.invoke(fn),()->true);
          }
        }`)
      execFileSync('javac',['-proc:none','-cp',cp,'-d',root,file],{windowsHide:true,timeout:30000})
      compiled.add(pkg)
    }
    const stdout=execFileSync('java',['-cp',cp,pkg+'.Probe'],{input,encoding:'utf8',windowsHide:true,timeout:20000})
    assert.deepEqual(stdout.trim().split(/\r?\n/).map(line=>line.replace(/^\[ModLattice\] probe /,'')),expected,key)
    t.diagnostic(key+' passed')
  }
})
