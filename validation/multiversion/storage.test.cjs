const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {TextDocument}=require('vscode-languageserver-textdocument')
const {Scripts}=require('../../dist-electron/platforms/bedrock/language/scripts')
const {dependencies}=require('../../dist-electron/platforms/bedrock/language/versions')
const {buildReference}=require('../../dist-electron/platforms/bedrock/language/reference')
const {scriptProgram}=require('../../dist-electron/platforms/bedrock/workspace/scriptProgram')
const {storageKey,storageProblem}=require('../../dist-electron/application/blockComponents')
const {projectStorage,installStorage}=require('../../dist-electron/platforms/bedrock/storage')
const {storageRuntime}=require('../../dist-electron/platforms/bedrock/storageRuntime')
const demo=fs.readFileSync('docs/block-storage.md','utf8').split('```ts')[1].split('```')[0].trim()
const manifest=JSON.stringify({header:{uuid:'12345678-9012-3456-7890-123456789012'},modules:[{type:'data'}],
  dependencies:[{module_name:'@minecraft/server',version:'2.12.0'}]})
const target='1.26.70'
const spec={rows:2,open:true}
test('documented script compiles on both generations, SDK completion and browser agree',()=>{
  for(const classic of ['1.12.2','1.13.2',undefined])
    scriptProgram(demo,'scripts/main.ts',why=>assert.fail(why),'forge',undefined,'common',classic)
  const path='/pack/scripts/main.ts'
  const doc=TextDocument.create(path,'typescript',1,demo)
  const sdk=dependencies(manifest,{target},true)
  const editor=new Scripts('/pack',sdk,new Map([[path,doc]]))
  try{
    assert(!editor.apiError(path),JSON.stringify(editor.apiError(path)))
    const complete=editor.complete(path,doc.positionAt(demo.indexOf('box.getData')+4))
    const members=buildReference({version:target}).entries.filter(e=>e.owner==='BlockStorage')
    assert.deepEqual(members.map(m=>m.name).sort(),['getData','itemCount','itemId','machine','setData','size','swapSlots'])
    for(const member of members){
      assert.equal(member.java,'mapped')
      assert(complete.some(c=>c.label===member.name))
    }
  }finally{editor.dispose()}
})
test('shared script SDK and completion use the public resource identifiers',()=>{
  const path='/pack/scripts/demo.ts'
  const source='import {world} from "@modlattice/core"; world.afterEvents.itemUse.subscribe(e=>e.source.dimension.spawnParticle("minecraft:flame",e.source.location))'
  const doc=TextDocument.create(path,'typescript',1,source)
  const editor=new Scripts('/pack',dependencies(manifest,{target},true),new Map([[path,doc]]))
  try{
    assert.deepEqual(editor.diagnostics(path),[])
    const ids=editor.complete(path,doc.positionAt(source.indexOf('flame')))
    assert.ok(ids.some(i=>i.label==='minecraft:flame'))
    assert.ok(!ids.some(i=>i.label==='minecraft:basic_flame_particle'))
  }finally{editor.dispose()}
})
test('projection stays opt-in, validates bounds and preserves native fields and existing entry',async()=>{
  for(const rows of [0,-1,7,1.2,'2'])assert.equal(storageProblem({[storageKey]:{rows,open:true}}),storageKey+'.rows')
  assert.equal(storageProblem({[storageKey]:{...spec,unknown:true}}),storageKey+'.unknown')
  const files={'scripts/sub/start.js':Buffer.from('import { blockEntities } from "@modlattice/core";\n// @modlattice/core')}
  const native={format_version:target,'minecraft:block':{description:{identifier:'test:box'},components:{'minecraft:friction':0.2}}}
  const pack=new Map()
  assert.equal(projectStorage(pack,native,JSON.stringify(native),'box.json'),undefined)
  assert.equal(await installStorage(pack,{},'scripts/main.js',target,manifest),undefined)
  native['minecraft:block'].components[storageKey]=spec
  const output=JSON.parse(projectStorage(pack,native,JSON.stringify(native),'box.json'))
  assert.equal(output['minecraft:block'].components['minecraft:friction'],0.2)
  assert.equal(output['minecraft:block'].components[storageKey],undefined)
  await assert.rejects(installStorage(pack,{},'scripts/main.js','1.21.80',manifest))
  await assert.rejects(installStorage(pack,{},'scripts/main.js',target,manifest.replace('2.12.0','1.9.0')))
  await assert.rejects(installStorage(pack,{'scripts/__ml_storage.js':Buffer.alloc(1)},'scripts/main.js',target,manifest))
  const entry='scripts/sub/start.js'
  const m=JSON.parse(await installStorage(pack,files,entry,target,manifest))
  assert.equal(m.dependencies.length,2)
  assert.match(files[entry].toString(),/from "\.\.\/__ml_storage.js"/)
  assert.match(files[entry].toString(),/\/\/ @modlattice\/core/)
  assert.equal(files['scripts/main.js'],undefined)
})
test('generated Bedrock form revalidates the selected inventory, moves whole stacks and rejects stale handles',async()=>{
  const runtime=storageRuntime({'test:box':spec},{2:'test:storage'},true)
  let interact,callback
  const sink={subscribe(){}}
  const world={afterEvents:{entityLoad:sink,blockExplode:sink,playerBreakBlock:sink},
    beforeEvents:{playerInteractWithBlock:{subscribe(fn){interact=fn}}}}
  const system={runInterval(){},run(fn){callback=fn}}
  const actions=[]
  class Form {
    title(){return this}
    button(){return this}
    async show(){return actions.shift()?.()??{canceled:true}}
  }
  const module=await import('data:text/javascript;base64,'+Buffer.from(runtime
    .replace('import {world,system} from "@minecraft/server";','export function start(world,system,ActionFormData){')
    .replace('import {ActionFormData} from "@minecraft/server-ui";','')
    .replace('export const blockEntities','const blockEntities')+'\nreturn blockEntities;}').toString('base64'))
  const core=module.start(world,system,Form)
  function inventory(size){
    const slots=Array(size)
    return {slots,size,getItem:i=>slots[i],moveItem(i,j,other){assert(!other.slots[j]);other.slots[j]=slots[i];slots[i]=undefined},
      swapItems(i,j){[slots[i],slots[j]]=[slots[j],slots[i]]}}
  }
  const bag=inventory(2),box=inventory(18),data=new Map([['block','test:box']])
  const item={typeId:'minecraft:apple',amount:3,nameTag:'Fresh'}
  const location={x:0,y:0,z:0}
  const entity={id:'box',isValid:true,typeId:'test:storage',getComponent:()=>({container:box}),
    getDynamicProperty:k=>data.get(k),setDynamicProperty:(k,v)=>data.set(k,v)}
  const dimension={id:'overworld',getEntities:()=>[entity]}
  const block={...location,dimension,typeId:'test:box',isValid:true}
  const player={id:'p',dimension,isValid:true,selectedSlotIndex:0,location,getComponent:()=>({container:bag})}
  async function use(action){
    actions.push(action)
    const evt={player,block,isFirstEvent:true}
    interact(evt)
    assert(evt.cancel)
    callback()
    await new Promise(resolve=>setImmediate(resolve))
  }
  bag.slots[0]=item
  await use(()=>({selection:0}))
  assert.equal(box.slots[0],item)
  assert(!bag.slots[0])
  await use(()=>{box.slots[0]={...item,amount:1};return {selection:0}})
  assert(!bag.slots[0])
  await use(()=>({selection:0}))
  assert.equal(bag.slots[0].amount,1)
  assert(!box.slots[0])
  const storage=core.get(block)
  storage.setData('x','one')
  assert.throws(()=>storage.setData('x','字'.repeat(3000)))
  assert.equal(storage.getData('x'),'one')
  assert.throws(()=>storage.swapSlots(0,18))
  entity.isValid=false
  assert.throws(()=>storage.getData('x'))
})
test('machine contract protects role slots, recipe inputs, capacity and native projection',()=>{
  const {newMachine,machineProblem,storageOf}=require('../../dist-electron/application/blockComponents')
  const key='modlattice:machine',config=newMachine(),r=config.recipes[0]
  assert.equal(machineProblem(config),undefined)
  for(const bad of [{interval:1.2},{generation:1001},{capacity:0},{title:''},{recipes:[]},
    {layout:{...config.layout,input:config.layout.energy}},{layout:{...config.layout,progress:27}},
    {recipes:[r,r]},{recipes:[{...r,give:65}]},{recipes:[{...r,output:'minecraft:air'}]},
    {recipes:[{...r,steps:0}]},{recipes:[{...r,cost:1001}]},{recipes:[{...r,input:'missing_id'}]}])
    assert(machineProblem({...config,...bad}),JSON.stringify(bad))
  const components={[key]:config,'minecraft:friction':0.2}
  assert(storageProblem({...components,[storageKey]:spec}))
  const def={'minecraft:block':{description:{identifier:'x:press'},components},format_version:target}
  const pack=new Map(),file=projectStorage(pack,def,JSON.stringify(def),'press.json')
  assert.deepEqual(pack.get('x:press'),storageOf(components,assert.fail))
  assert(!file.toString().includes(key))
  assert.equal(JSON.parse(file)['minecraft:block'].components['minecraft:friction'],0.2)
  assert(def['minecraft:block'].components[key])
  def['minecraft:block'].permutations=[{components}]
  assert.throws(()=>projectStorage(new Map(),def,JSON.stringify(def),'press.json'))
})
test('machine tutorial, editor completion, API browser and script_api agree',()=>{
  const {lookupCapability}=require('../../dist-electron/application/scriptApi')
  const sample=fs.readFileSync('docs/machines.md','utf8').split('```ts')[1].split('```')[0].trim()
  for(const classic of ['1.12.2','1.13.2',undefined])
    scriptProgram(sample,'scripts/main.ts',why=>assert.fail(why),'forge',undefined,'common',classic)
  const path='/pack/scripts/main.ts',doc=TextDocument.create(path,'typescript',1,sample)
  const editor=new Scripts('/pack',dependencies(manifest,{target},true),new Map([[path,doc]]))
  try{
    assert(!editor.apiError(path),JSON.stringify(editor.apiError(path)))
    const complete=editor.complete(path,doc.positionAt(sample.indexOf('machine.energy')+8))
    const members=buildReference({version:target}).entries.filter(e=>e.owner==='Machine')
    assert.equal(members.length,10)
    for(const m of members){
      assert.equal(m.java,'mapped',m.name)
      assert(complete.some(c=>c.label===m.name),m.name)
      assert.equal(lookupCapability('Machine.'+m.name,'fabric','@modlattice/core').supported,true)
    }
  }finally{editor.dispose()}
})
test('machine handles input changes, paused reload and blocked output with interaction disabled',async()=>{
  const {newMachine}=require('../../dist-electron/application/blockComponents')
  const c=newMachine()
  c.interval=2;c.generation=1;c.capacity=20;c.open=false
  c.recipes=[{input:'a:ore',output:'a:dust',take:2,give:3,steps:3,cost:2}]
  const raw=storageRuntime({'a:press':{machine:c,rows:3,open:false}},{3:'a:inv'},false)
  const steps=[],hooks={}
  const signal=k=>({subscribe:fn=>{hooks[k]=fn}})
  const system={runInterval(fn,n){if(n===1)steps.push(fn)}}
  const world={afterEvents:Object.fromEntries(['playerPlaceBlock','playerBreakBlock','entityLoad','blockExplode'].map(k=>[k,signal(k)]))}
  class ItemStack {
    constructor(typeId,amount){this.typeId=typeId;this.amount=amount;this.maxAmount=64}
    isStackableWith(item){return this.typeId===item.typeId&&this.nameTag===item.nameTag}
    clone(){return Object.assign(new ItemStack(),this)}
  }
  const js=raw.replace('import {world,system,ItemStack} from "@minecraft/server";','export function start(world,system,ItemStack){')
    .replace('export const blockEntities','const blockEntities')+'\nreturn blockEntities;}'
  const module=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'))
  const inv=new Array(27),data=new Map()
  const container={size:27,getItem:i=>inv[i]?.clone(),setItem(i,s){inv[i]=s?.clone()}}
  const block={x:0,y:0,z:0,typeId:'a:press',isValid:true}
  let entity
  const dim=block.dimension={getEntities:()=>entity?[entity]:[],getBlock:()=>block,spawnEntity(typeId,location){
    return entity={id:'one',isValid:true,typeId,dimension:dim,location,getComponent:()=>({container}),
      getDynamicProperty:k=>data.get(k),setDynamicProperty:(k,v)=>data.set(k,v)}
  }}
  const run=n=>{for(let i=0;i<n;i++)steps.at(-1)()}
  const core=module.start(world,system,ItemStack)
  hooks.playerPlaceBlock({block})
  assert(entity)
  inv[10]=new ItemStack('a:ore',4)
  const box=core.get(block),unit=box.machine
  assert.throws(()=>box.swapSlots(10,16))
  assert.throws(()=>unit.addEnergy(-1))
  run(2);assert.equal(unit.state,'starved')
  run(2);assert.equal(unit.progress,1)
  inv[10]=new ItemStack('a:other',2)
  run(2);assert.equal(unit.progress,0)
  inv[10]=new ItemStack('a:ore',4);inv[16]=new ItemStack('a:dust',62)
  run(4);assert.equal(unit.state,'blocked');assert.equal(inv[10].amount,4)
  inv[16].amount=58;inv[16].nameTag='reserved'
  run(4);assert.equal(unit.state,'blocked')
  delete inv[16].nameTag
  assert.equal(unit.addEnergy(99),15)
  run(2);unit.setEnabled(false);run(12)
  assert.equal(unit.progress,1)
  const next=module.start(world,system,ItemStack)
  hooks.entityLoad({entity})
  const restored=next.get(block).machine
  assert.equal(restored.progress,1);assert.equal(restored.enabled,false)
  restored.setEnabled(true);run(4)
  assert.equal(inv[10].amount,2);assert.equal(inv[16].amount,61)
  run(6);assert.equal(inv[10],undefined);assert.equal(inv[16].amount,64)
  entity.isValid=false
  assert.throws(()=>restored.setEnabled(false))
})
