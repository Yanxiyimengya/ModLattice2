const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs/promises')
const os = require('node:os')
const {unzipSync} = require('fflate')
const {PNG} = require('pngjs')
const out = process.env.ML_KERNEL_OUT || path.resolve(__dirname,'../../dist-electron')
const {nativeWorkspace} = require(out+'/workspace')
const {openProject} = require(out+'/hosts/node')
const {patch} = require(out+'/platforms/bedrock/bedrock')
const {bedrockWorkspace} = require(out+'/platforms/bedrock')
const {portableContent} = require(out+'/platforms/bedrock/workspace/portable')
const {javaItems} = require(out+'/platforms/java/items')
const {applies,loaders} = require(out+'/application/itemTargets')
const version='1.26.70', targets=['bedrock',...loaders]
const json = bytes=>JSON.parse(Buffer.from(bytes))
const card = files=>json(files['modlattice/items-v1.json']).items
const jar = (batch,key)=>unzipSync(batch.files.find(f=>f.name.startsWith('mlsugar-'+key+'-')).bytes)
const asset = 'assets/mlsugar/'
const spec = {kind:'item',id:'mlsugar:berry',name:'Candy',itemPreset:'food',language:'js'}
test('shipped loader classes match the Java source revision and contain no client test harness',async()=>{
  const dir=path.resolve(__dirname,'../../runtime-java/1.21.4')
  const {source}=require(out+'/platforms/java/classes.json')
  const classes=require(out+'/platforms/java/items').decodeRuntime()
  const hash=require('node:crypto').createHash('sha256')
  for(const name of require('../../runtime-java/1.21.4/sources.json'))
    hash.update((await fs.readFile(path.join(dir,name+'.java'),'utf8')).replaceAll('\r\n','\n'))
  assert.equal(hash.digest('hex'),source,'rebuild the item bridge with runtime-java/1.21.4/build.cjs')
  for(const id of loaders)for(const [name,value] of Object.entries(classes[id])) {
    const code=Buffer.from(value,'base64')
    assert.equal(code.readUInt32BE(0),0xcafebabe)
    assert.equal(code.readUInt16BE(6),65)
    const text=code.toString('latin1')
    assert.doesNotMatch(text,/lab\/Lab|org\/mozilla\/javascript/)
    // The form screen is a dedicated client entry, alongside the existing renderer.
    if(!/\/(?:PlayerPoseMixin|PlayerPoses|Visuals|ClientScripts)(?:\$|\.)|\/FormScreen(?:\$|\.)|\$Client(?:\$|\.)/.test(name))
      assert(!text.includes('net/minecraft/client/'),id+' client dependency in '+name)
  }
})
async function fixture(t,defaultScope) {
  const folder=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'ml-items-'))
  const app=nativeWorkspace(folder,new Set([folder]),new Set(),()=>{})
  t.after(async()=>{
    await app.dispose()
    assert.match(path.basename(folder),/^ml-items-/)
    await fs.rm(folder,{recursive:true,force:true,maxRetries:3})
  })
  const {api}=app
  const session=await api.createProject(folder,{kind:'ice',name:'Sugar',type:'附加包',namespace:'mlsugar',version,defaultScope})
  const root=session.project.path, id=session.id
  const snapshot=async()=>(await openProject(root)).snapshot
  return {api,app,id,root,folder,snapshot}
}
test('throwable input, wall collision, entity hit and timeout release timers and models',()=>{
  const {throwableSource}=require(out+'/platforms/bedrock/workspace/throwable')
  const script=throwableSource('demo:orb','demo:flight',true).replace(/^import .*\n/,'')
  const stages=[]
  let use,timer,removed=0,spawned=0,mode
  const world={afterEvents:{itemUse:{subscribe(fn){use=fn}}}}
  const system={currentTick:1,runInterval(fn){assert.equal(timer,undefined);timer=fn;return 1},clearRun(){timer=undefined}}
  const entity={id:'pig',typeId:'minecraft:pig',isValid:true,hasComponent:()=>true,
    getAABB:()=>({center:{x:0,y:1.6,z:3},extent:{x:0.3,y:0.5,z:0.3}})}
  const source={id:'player',isValid:true,getViewDirection:()=>({x:0,y:0,z:1}),getHeadLocation:()=>({x:0,y:1.5,z:0}),
    dimension:{id:'overworld',spawnParticle(){},playSound(){},getEntities:()=>mode==='expire'?[]:[entity],
      getBlock:p=>({isAir:mode!=='blocked'||p.z<2}),spawnEntity(){spawned++;return {isValid:true,teleport(){},remove(){removed++}}}}}
  Function('world','system','console',script)(world,system,{warn(line){stages.push(line.split(' ')[1])}})
  use({source,itemStack:{typeId:'demo:unrelated'}})
  assert.equal(spawned,0)
  for(mode of ['blocked','hit','expire']){
    use({source,itemStack:{typeId:'demo:orb'}})
    use({source,itemStack:{typeId:'demo:orb'}})
    for(let t=0;timer&&t<36;t++){system.currentTick++;timer()}
    assert.equal(timer,undefined)
    assert.equal(stages.at(-1),mode)
  }
  assert.equal(spawned,3)
  assert.equal(removed,3)
})
test('throwable starter builds with a reusable item, native use bridge and three Java programs',async t=>{
  const {api,app,id}=await fixture(t,'common')
  const {throwableSource}=require(out+'/platforms/bedrock/workspace/throwable')
  await api.createContent(id,{...spec,itemPreset:'usable',creationScope:'common'})
  await api.createContent(id,{kind:'script',language:'js',id:'main',name:'main',creationScope:'common',
    source:throwableSource('mlsugar:berry','',true)})
  const batch=await app.prepareItems(id,version,targets)
  assert.deepEqual(batch.issues,[])
  for(const l of loaders)assert.equal(json(jar(batch,l)['modlattice/items-v1.json']).scripts.length,1)
  const bp=unzipSync(unzipSync(batch.files.find(f=>f.name.endsWith('.mcaddon')).bytes)['BP.mcpack'])
  const main=Buffer.from(bp['scripts/main.js']).toString()
  assert.match(main,/__mlMediaUse.subscribe/)
  assert.match(main,/\[MLUSE\]/)
})

test('usable items export a scoped Bedrock component and non-food items on three Java loaders',async t=>{
  const {api,app,id}=await fixture(t,'common')
  const file=await api.createContent(id,{...spec,itemPreset:'usable',creationScope:'common'})
  const initial=await api.readDocument(id,file)
  const build=async()=>{
    const batch=await app.prepareItems(id,version,targets)
    assert.deepEqual(batch.issues,[])
    for(const loader of loaders){
      const [item]=card(jar(batch,loader))
      assert.equal(item.food,undefined)
      assert.equal(item.stack,1)
    }
    const bp=unzipSync(unzipSync(batch.files.find(f=>f.name.endsWith('.mcaddon')).bytes)['BP.mcpack'])
    const components=json(bp['items/mlsugar_berry.json'])['minecraft:item'].components
    const name=Object.keys(components).find(k=>/^ml_[0-9a-f]+:use$/.test(k))
    assert(name)
    assert.equal(components['minecraft:interact_button'],true)
    assert(!components['modlattice:usable'])
    assert(!components['minecraft:food'])
    assert(Buffer.from(bp['scripts/__ml_use.js']).toString().includes(name))
    assert(json(bp['manifest.json']).modules.some(m=>m.entry==='scripts/main.js'))
    assert.equal((await api.readDocument(id,file)).hash,initial.hash)
    return Buffer.from(bp['scripts/main.js']).toString()
  }
  assert.match(await build(),/__ml_use/)
  await api.createContent(id,{kind:'script',language:'js',id:'main',name:'main',creationScope:'common',
    source:'import {world as w} from "@modlattice/core"; w.afterEvents.itemUse.subscribe(e=>e.source.sendMessage(e.itemStack.typeId));'})
  assert.match(await build(),/__mlMediaUse.subscribe/)
})

test('usable runtime forwards a custom use once per player and preserves native items',()=>{
  const {useRuntime}=require(out+'/platforms/bedrock/usable')
  let component,native
  const system={currentTick:10,beforeEvents:{startup:{subscribe(fn){
    fn({itemComponentRegistry:{registerCustomComponent(id,events){component=events}}})
  }}}}
  const world={afterEvents:{itemUse:{subscribe(fn){native=fn}}}}
  const source=useRuntime('ml_test:use',['demo:ball']).replace(/^import .*\n/,'').replace('export const','const')
  const signal=Function('world','system',source+'\nreturn itemUse')(world,system)
  const received=[]
  const listener=signal.subscribe(e=>received.push(e.source.id))
  const event={source:{id:'one'},itemStack:{typeId:'demo:ball'}}
  component.onUse(event)
  native(event)
  component.onUseOn({...event,source:{id:'two'}})
  system.currentTick++
  native(event)
  component.onUse(event)
  native({...event,itemStack:{typeId:'minecraft:stick'}})
  signal.unsubscribe(listener)
  system.currentTick++
  component.onUse(event)
  assert.deepEqual(received,['one','two','one','one'])
})

test('portable item numeric boundaries reject invalid edits before any target build',async t=>{
  const {api,id}=await fixture(t,'common')
  const file=await api.createContent(id,{...spec,creationScope:'common'})
  const doc=await api.readDocument(id,file)
  const edit=(key,value)=>patch(doc.content,['minecraft:item','components','minecraft:use_modifiers',key],value,file)
  for(const n of [0,0.049,60.001,3600]){
    await assert.rejects(api.saveDocument(id,file,edit('use_duration',n),doc.hash))
    assert.equal((await api.readDocument(id,file)).hash,doc.hash)
  }
  assert.equal((await api.saveDocument(id,file,edit('use_duration',60),doc.hash)).status,'saved')
})

test('runtime inspection retains parsed Bedrock scripting messages, redacts paths and excludes chat',()=>{
  const {runtimeTrace}=require(out+'/agent/runtimeTrace')
  const {gameRecord}=require(out+'/runtime/log')
  const {parseRecord}=require(out+'/platforms/bedrock/runtime/contentLog')
  const trace=runtimeTrace()
  const lines=['[Scripting][Warning] fired','[Scripting][Error] problem C:/test/world.txt',
    '[CHAT][Info] [Scripting] private','[Other][Info] irrelevant','[Scripting][Info] [MLUSE] launch test:orb 45']
    .map(s=>gameRecord(parseRecord('[12:20:00]'+s,'game.log'),'Bedrock'))
  trace.push({state:{action:'run',target:'bedrock',id:'test',log:'reading'},lines})
  const result=trace.read({})
  assert.deepEqual(result.counts,{retained:3,script:2,interaction:1,errors:1})
  assert.match(JSON.stringify(result),/fired/)
  assert.doesNotMatch(JSON.stringify(result),/private|world.txt|irrelevant/)
  assert.equal(trace.read({kind:'interaction'}).rows[0].type,'test:orb')
  assert.equal(trace.read({cursor:result.cursor}).rows.length,0)
})

test('pose rendering respects joint hierarchy, shared camera and texture pixels',()=>{
  const {renderPoseStrip}=require(out+'/platforms/bedrock/agent/editor/posePreview')
  const texture=new PNG({width:16,height:16})
  for(let i=0;i<texture.data.length;i+=4)texture.data.writeUInt32BE(0xeb7745ff,i)
  const model={'minecraft:geometry':[{description:{texture_width:16,texture_height:16},
    bones:[{name:'child',parent:'parent',cubes:[{origin:[0,0,0],size:[3,3,3],uv:[0,0]}]},{name:'parent'}]}]}
  const png=renderPoseStrip(model,PNG.sync.write(texture),[{}, {parent:{position:[0,5,0]}}],0,0)
  const at=(x,y)=>png.data.readUInt32BE(4*(x+y*png.width))
  assert(at(96,152)>0)
  assert.equal(at(96,40),0)
  assert.equal(at(288,152),0)
  assert(at(288,40)>0)
  assert(at(96,152)>>>24>170)
})
test('layered animation sampling includes each active bone and allows solo preview',()=>{
  const {sampleAnimation}=require(out+'/platforms/bedrock/agent/editor/animationBinding')
  const animations={one:{loop:true,animation_length:1,bones:{root:{rotation:[0,30,0]}}},
    two:{loop:true,animation_length:1,bones:{root:{position:[2,0,1]},cap:{rotation:[40,0,0]}}}}
  const data=Buffer.from(JSON.stringify({format_version:'1.8.0',animations}))
  const sample=opts=>sampleAnimation(data,opts,{a:'one',b:'two'})
  const mix=sample({timeMs:250})
  assert.deepEqual(mix.layers,['a','b'])
  assert.equal(mix.bones,2)
  assert.deepEqual(mix.pose.root.position,[2,0,1])
  assert.deepEqual(mix.pose.root.rotation,[0,30,0])
  assert.equal(sample({clip:'one'}).bones,1)
})

test('MCP source line endings normalize only for code, in single and batch calls',async()=>{
  const {compactWorkspace}=require(out+'/agent/mcp/operations')
  const work=compactWorkspace({call:async(name,args)=>args})
  const op=name=>({name,arguments:{source:'first\r\nsecond',find:'a\r\nb'}})
  const single=await work.call('project_call',op('script_preview'))
  assert.equal(single.source,'first\nsecond')
  assert.equal(single.find,'a\r\nb')
  const batch=await work.call('project_batch',{steps:[op('script_create'),op('item_preview')]},new AbortController().signal)
  assert.deepEqual(batch.results.map(a=>a.source),['first\nsecond','first\r\nsecond'])
})

for(const scope of ['bedrock','common'])test('empty '+scope+' add-on exports every loader without changing the project',async t=>{
  const {api,app,id,snapshot}=await fixture(t,scope)
  const before=await snapshot()
  assert.equal(before.profiles.has('java-fabric'),scope==='common')
  const batch=await app.prepareItems(id,version,targets)
  assert.deepEqual(batch.issues,[])
  assert.deepEqual(batch.files.map(f=>f.target),targets)
  for(const loader of loaders){
    const files=jar(batch,loader)
    const content=json(files['modlattice/items-v1.json'])
    assert.equal(content.modId,'mlsugar')
    for(const k of ['items','blocks','entities','particles','trades'])assert.deepEqual(content[k],[])
    if(loader==='fabric')assert.equal(json(files['fabric.mod.json']).id,'mlsugar')
    else assert.match(Buffer.from(files[loader==='forge'?'META-INF/mods.toml':'META-INF/neoforge.mods.toml']).toString(),/modId="mlsugar"/)
    assert(files['META-INF/'+(loader==='fabric'?'jars':'jarjar')+'/modlattice_items.jar'])
  }
  await batch.verify()
  assert.deepEqual([...(await snapshot()).hashes].sort(),[...before.hashes].sort())
  await api.createContent(id,{...spec,creationScope:'bedrock'})
  const single=await app.prepareItems(id,version,['fabric'])
  assert.deepEqual(single.issues,[])
  assert.deepEqual(card(jar(single,'fabric')),[])
})
test('block controls survive save and export with independent collision and selection on all targets',async t=>{
  const {api,app,id}=await fixture(t,'common')
  const cases=[
    ['pass',false,true,[],[[0,0,0,16,16,16]]],
    ['half',{origin:[-8,0,-8],size:[16,8,16]},false,[[0,0,0,16,8,16]],[]],
    ['portal',false,false,[],[]],
    ['tall',[{min:[0,0,0],max:[4,24,4]},{min:[12,0,12],max:[16,16,16]}],true,
      [[0,0,0,4,24,4],[12,0,12,16,16,16]],[[0,0,0,16,16,16]]]
  ]
  for(const [key,collision,selection] of cases){
    const path=await api.createContent(id,{kind:'block',id:'mlsugar:'+key,language:'js',name:'',creationScope:'common'})
    const doc=await api.readDocument(id,path),obj=JSON.parse(doc.content)
    obj['minecraft:block'].components={'minecraft:collision_box':collision,'minecraft:selection_box':selection}
    assert.equal((await api.saveDocument(id,path,JSON.stringify(obj),doc.hash)).status,'saved')
  }
  const batch=await app.prepareItems(id,version,targets)
  assert.deepEqual(batch.issues,[])
  const bp=unzipSync(unzipSync(batch.files.find(f=>f.name.endsWith('.mcaddon')).bytes)['BP.mcpack'])
  for(const [key,collision,selection,boxes,pick] of cases){
    const c=json(bp['blocks/mlsugar_'+key+'.json'])['minecraft:block'].components
    assert.deepEqual(c['minecraft:collision_box'],collision)
    assert.deepEqual(c['minecraft:selection_box'],selection)
    for(const loader of loaders){
      const spec=json(jar(batch,loader)['modlattice/items-v1.json']).blocks.find(s=>s.name===key)
      assert.deepEqual(spec.collision,boxes)
      assert.deepEqual(spec.selection,pick)
    }
  }
})
test('block material numbers and Java component boundaries are checked before a project write',async t=>{
  const {api,id}=await fixture(t,'common')
  const create=scope=>api.createContent(id,{kind:'block',id:'mlsugar:'+scope,language:'js',name:'',creationScope:scope})
  for(const scope of ['common','java','bedrock']){
    const path=await create(scope)
    const doc=await api.readDocument(id,path),obj=JSON.parse(doc.content)
    const body=obj['minecraft:block']
    const save=components=>{body.components=components;return api.saveDocument(id,path,JSON.stringify(obj),doc.hash)}
    for(const ao of [true,false,-1,10.1]){
      const materials={'*':{texture:'stone',render_method:'opaque',ambient_occlusion:ao,face_dimming:true}}
      await assert.rejects(save({'minecraft:geometry':'minecraft:geometry.full_block','minecraft:material_instances':materials}),e=>
        JSON.stringify(e.detail).includes('invalidAmbient')||e.message.includes('0')&&e.message.includes('10'))
    }
    await assert.rejects(save({'minecraft:destructible_by_mining':{seconds_to_destroy:4}}),
      e=>JSON.stringify(e.detail).includes('base_time_to_destroy')||e.message.includes('base_time_to_destroy'))
    const native={'minecraft:light_dampening':3}
    if(scope==='bedrock')assert.equal((await save(native)).status,'saved')
    else {
      await assert.rejects(save(native),e=>e.detail?.params?.field==='minecraft:light_dampening')
      assert.equal((await api.readDocument(id,path)).hash,doc.hash)
    }
  }
})
test('profile preflight identifies incompatible locks before a common creation without modifying them',async t=>{
  const {api,app,id,root,snapshot}=await fixture(t,'common')
  await api.closeProject(id)
  const store=await openProject(root)
  const edits=loaders.map(loader=>{
    const p=store.snapshot.profiles.get('java-'+loader)
    return {path:'profiles/'+p.id+'.json',value:{...p,options:{...p.options,runtime:'1.3.0'}}}
  })
  await store.commit('legacy',edits)
  const reopened=await api.openProject(root)
  const catalog=await api.catalog(reopened.id)
  assert.deepEqual(catalog.blockedJavaProfiles,loaders)
  const {checkJavaProfiles}=require(out+'/platforms/bedrock/agent/editor/diagnostics')
  assert.throws(()=>checkJavaProfiles(catalog),e=>e.code==='unsupported')
  const batch=await app.prepareItems(reopened.id,version,loaders)
  assert.equal(batch.files.length,0)
  assert.deepEqual(batch.issues.map(issue=>issue.params.path),loaders)
  await assert.rejects(api.createContent(reopened.id,{...spec,creationScope:'common'}),/java-fabric/)
  assert.deepEqual([...(await snapshot()).hashes].sort(),[...store.snapshot.hashes].sort())
})
test('current common project saves typed script and item, exporting all four targets',async t=>{
  const {api,app,id}=await fixture(t,'common')
  assert.deepEqual((await api.catalog(id)).blockedJavaProfiles,[])
  await api.createContent(id,{kind:'script',language:'ts',id:'main',name:'main',
    source:'// @modlattice common\nimport {world,Entity,Player,Vector3} from "@minecraft/server";\n'+
      'function alert(e:Entity,pos:Vector3){if(e instanceof Player)e.sendMessage(JSON.stringify([pos.x,e.typeId.replace("minecraft:","")]))}\n'+
      'world.afterEvents.playerSpawn.subscribe(ev=>alert(ev.player,ev.player.location));'})
  await api.createContent(id,{...spec,creationScope:'common'})
  const batch=await app.prepareItems(id,version,targets)
  assert.deepEqual(batch.issues,[])
  for(const l of loaders){
    assert.equal(json(jar(batch,l)['modlattice/items-v1.json']).scripts.length,1)
  }
})
test('creating UI scripts pins native dependencies only for native targets and rolls back invalid SDK imports',async t=>{
  const {api,id,root,folder,snapshot}=await fixture(t,'common')
  const manifest=async()=>{
    const store=await openProject(root)
    const result=await bedrockWorkspace(store,folder).build()
    return json(result.files.get('BP/manifest.json')).dependencies
  }
  assert.equal([...(await snapshot()).content.values()].some(r=>r.kind==='pack'),false)
  await assert.rejects(api.readDocument(id,'BP/manifest.json'))
  const uiCount=async()=>((await manifest())??[]).filter(d=>d.module_name==='@minecraft/server-ui').length
  const source=`import { world, system } from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";
async function openMenu(){
  await system.waitTicks(5);
  const player=world.getAllPlayers()[0];
  if(player)await new ActionFormData().button("OK").show(player);
}
system.run(openMenu);`
  const create=(id,creationScope,body=source)=>({kind:'script',id,name:id,language:'ts',source:'// @modlattice '+creationScope+'\n'+body})
  assert.equal(await uiCount(),0)
  const original=await manifest()
  await assert.rejects(api.createContent(id,create('main','common',source.replaceAll('ActionFormData','MissingFormData'))))
  assert.deepEqual(await manifest(),original)
  await api.createContent(id,create('extra','java'))
  assert.deepEqual(await manifest(),original)
  await api.createContent(id,create('main','common'))
  await api.createContent(id,create('second','common'))
  assert.equal(await uiCount(),1)
  assert.equal((await manifest()).filter(d=>d.module_name==='@minecraft/server').length,1)
})
for(const recipe of ['shapeless','shaped'])test(recipe+' drafts allow new blocks, then publish the completed recipe',async t=>{
  const {api,id,app,snapshot}=await fixture(t)
  const create={name:'',language:'js',creationScope:'common'}
  const file=await api.createContent(id,{...create,kind:'recipe',id:'mlsugar:sb',recipe,recipeExample:false})
  const draft=await app.prepareItems(id,version,['fabric'])
  assert.equal(draft.files.length,0)
  assert.match(JSON.stringify(draft.issues),/studio.recipeDraft/)
  const block=await api.createContent(id,{...create,kind:'block',name:'测试方块',id:'mlsugar:block_b'})
  assert.equal((await api.catalog(id)).platforms.find(r=>r.path===block).scope,'common')
  const doc=await api.readDocument(id,file),obj=JSON.parse(doc.content),body=obj['minecraft:recipe_'+recipe]
  const part={item:'minecraft:amethyst_shard'}
  if(recipe==='shaped')Object.assign(body,{pattern:['A'],key:{A:part}})
  else body.ingredients=[part,{item:'minecraft:granite'}]
  body.result={item:'mlsugar:block_b',count:1}
  assert.equal((await api.saveDocument(id,file,JSON.stringify(obj,null,2),doc.hash)).status,'saved')
  assert.equal(portableContent(await snapshot(),'fabric').recipes.length,1)
  const batch=await app.prepareItems(id,version,targets)
  assert.deepEqual(batch.issues,[])
  assert.equal(batch.files.length,4)
  for(const loader of loaders){
    const files=jar(batch,loader),craft=json(files['data/mlsugar/recipe/sb.json'])
    assert.equal(craft.result.id,'mlsugar:block_b')
    assert.equal(recipe==='shaped'?craft.key.A:craft.ingredients[0],part.item)
    assert.equal(json(files[asset+'lang/en_us.json'])['block.mlsugar.block_b'],'测试方块')
    assert.equal(json(files['modlattice/items-v1.json']).blocks[0].tab,'building_blocks')
  }
})
for(const scope of ['common','java','bedrock'])test('new project persists '+scope+' defaults and keeps the user tree flat',async t=>{
  const {api,id,root,snapshot}=await fixture(t,scope==='common'?undefined:scope)
  const javaTargets=async()=> (await api.runtime(id,{type:'inspect'})).targets.filter(r=>r.id.startsWith('java:')).map(r=>r.id).sort()
  const expected=loaders.map(k=>'java:'+k)
  assert.deepEqual(await javaTargets(),scope==='bedrock'?[]:expected)
  assert.equal((await snapshot()).profiles.size,scope==='bedrock'?2:5)
  const block=await api.createContent(id,{kind:'block',name:'Cube',id:'mlsugar:cube',language:'js'})
  await api.closeProject(id)
  const opened=await api.openProject(root)
  assert.equal(opened.project.defaultScope,scope)
  const item=await api.createContent(opened.id,{kind:'item',name:'Candy',id:'mlsugar:sweet',language:'js',itemPreset:'plain'})
  const recipe=await api.createContent(opened.id,{kind:'recipe',name:'',id:'mlsugar:test',language:'js',recipe:'shaped'})
  const before=await api.catalog(opened.id)
  assert.deepEqual(before.tree.folders,[])
  for(const path of [block,item,recipe])assert.equal(before.platforms.find(r=>r.path===path).scope,scope)
  const next=scope==='bedrock'?'java':'bedrock'
  const updated=await api.editProject(root,opened.project.metadataHash,{kind:'ice',name:'Sugar',type:'附加包',namespace:'mlsugar',version,defaultScope:next})
  assert.equal(updated.defaultScope,next)
  const other=await api.createContent(opened.id,{kind:'block',name:'Second',id:'mlsugar:second',language:'js'})
  const after=await api.catalog(opened.id)
  assert.equal(after.platforms.find(r=>r.path===other).scope,next)
  assert.equal(after.platforms.find(r=>r.path===block).scope,scope)
})
test('first block defaults to common and explicit native blocks stay isolated',async t=>{
  const {api,id,app,snapshot}=await fixture(t)
  const input={kind:'block',name:'Cube',language:'js'}
  await api.createContent(id,{...input,id:'mlsugar:cube'})
  await api.createContent(id,{...input,id:'mlsugar:native',creationScope:'bedrock'})
  const data=await snapshot()
  const scope=key=>[...data.content.values()].find(r=>r.key===key).properties.scope
  assert.equal(scope('mlsugar:cube'),'common')
  assert.equal(scope('mlsugar:native'),'bedrock')
  const batch=await app.prepareItems(id,version,targets)
  assert.deepEqual(batch.issues,[])
  assert.equal(batch.files.length,4)
  for(const l of loaders)assert.deepEqual(json(jar(batch,l)['modlattice/items-v1.json']).blocks.map(r=>r.name),['cube'])
})
test('a recipe cannot extend its input or output blocks to another platform',async t=>{
  const {api,id,root}=await fixture(t)
  const spec={name:'',language:'js',creationScope:'common'}
  for(const key of ['input','output','unused'])await api.createContent(id,{...spec,kind:'block',id:'mlsugar:'+key})
  const file=await api.createContent(id,{...spec,kind:'recipe',id:'mlsugar:convert',recipe:'shaped',recipeExample:false})
  const d=await api.readDocument(id,file),o=JSON.parse(d.content)
  Object.assign(o['minecraft:recipe_shaped'],{pattern:['A'],key:{A:{item:'mlsugar:input'}},result:{item:'mlsugar:output'}})
  assert.equal((await api.saveDocument(id,file,JSON.stringify(o),d.hash)).status,'saved')
  await api.closeProject(id)
  const store=await openProject(root)
  const blocks=[...store.snapshot.content.values()].filter(r=>r.kind==='block').map(r=>({...r,properties:{}}))
  const record=r=>({path:'content/'+r.id+'.json',value:r})
  const recipe=[...store.snapshot.content.values()].find(r=>r.kind==='recipe')
  await store.commit('forge only',[record({...recipe,properties:{...recipe.properties,scope:'java',loaders:['forge']}})])
  const forge=portableContent(store.snapshot,'forge')
  assert.equal(forge.recipes[0].key.A,'mlsugar:input')
  assert.equal(forge.recipes[0].result,'mlsugar:output')
  assert.deepEqual(portableContent(store.snapshot,'fabric').recipes,[])
  await store.commit('unscoped',blocks.map(record))
  assert.throws(()=>portableContent(store.snapshot,'forge'),e=>e.detail?.key==='studio.recipeInputScope')
  const input=blocks.find(r=>r.key==='mlsugar:input')
  await store.commit('enable input',[record({...input,properties:{scope:'common'}})])
  assert.throws(()=>portableContent(store.snapshot,'forge'),e=>e.detail?.key==='studio.recipeResultScope')
})
test('scope migration is revision-checked, undoable and preserves native data and dormant Java fields',async t=>{
  const {api,id,snapshot,app}=await fixture(t)
  const file=await api.createContent(id,spec)
  const original=await api.readDocument(id,file)
  const legacy=await api.createContent(id,{kind:'block',id:'mlsugar:old',name:'Legacy',language:'js',creationScope:'bedrock'})
  const cat=await api.catalog(id),item=cat.platforms.find(r=>r.path===file)
  assert.equal(cat.platforms.find(r=>r.path===legacy).scope,'bedrock')
  const request={revision:cat.platformRevision,ids:[item.id],preview:true,setting:{scope:'java',loaders:['forge'],tab:'combat'}}
  assert.deepEqual((await api.changePlatforms(id,request)).sort(),[file,'RP/textures/items/berry.png'].sort())
  assert.equal((await api.catalog(id)).platformRevision,cat.platformRevision)
  assert.equal((await snapshot()).content.get(item.id).properties.scope,'common')
  await api.changePlatforms(id,{...request,preview:false})
  await assert.rejects(api.changePlatforms(id,request))
  assert.equal((await api.readDocument(id,file)).content,original.content)
  const data=await snapshot()
  assert(![...data.content.values()].some(r=>applies(r,'fabric')))
  assert.equal(portableContent(data,'forge').items[0].tab,'combat')
  assert.equal(portableContent(data,'forge').recipes.length,0)
  assert(![...data.content.values()].some(r=>applies(r,'neoforge')))
  const batch=await app.prepareItems(id,version,['bedrock'])
  assert.deepEqual(batch.issues,[])
  const bp=unzipSync(unzipSync(batch.files[0].bytes)['BP.mcpack'])
  assert(!bp['items/mlsugar_berry.json']&&!bp['recipes/berry_craft.json'])
  assert(bp[legacy.slice(3)])
  await api.projectHistory(id,'undo')
  assert.equal((await snapshot()).content.get(item.id).properties.scope,'common')
  await api.projectHistory(id,'redo')
  const doc=await api.readDocument(id,file)
  const value=patch(doc.content,['minecraft:item','components','minecraft:food','nutrition'],5,file)
  assert.equal((await api.saveDocument(id,file,value,doc.hash)).status,'saved')
  const change=async scope=>api.changePlatforms(id,{...request,revision:(await api.catalog(id)).platformRevision,preview:false,setting:{scope}})
  await change('bedrock')
  await change('common')
  const current=(await snapshot()).content.get(item.id)
  assert.equal(current.properties.javaTab,'combat')
  assert.equal(current.properties.nutrition,5)
  assert.equal((await api.readDocument(id,file)).content,value)
})

test('item migration rejects unsupported Java components during preview without changing the project',async t=>{
  const {api,id,snapshot,app}=await fixture(t)
  const file=await api.createContent(id,{kind:'item',name:'Old',id:'mlsugar:legacy',language:'js',creationScope:'bedrock'})
  const tool=await api.createContent(id,{kind:'item',name:'Tool',id:'mlsugar:tool',language:'js',itemPreset:'tool'})
  const before=await api.catalog(id),old=before.platforms.find(r=>r.path===file),other=before.platforms.find(r=>r.path===tool)
  const doc=await api.readDocument(id,file)
  const request={ids:[old.id],setting:{scope:'common',tab:'combat'},revision:before.platformRevision,preview:false}
  await assert.rejects(api.changePlatforms(id,{...request,ids:[old.id,other.id],preview:true}),
    e=>e.detail?.key==='studio.sharedInvalid'&&e.detail.params.id==='mlsugar:tool')
  assert.equal((await api.catalog(id)).platformRevision,before.platformRevision)
  assert.equal((await snapshot()).profiles.size,5)
  await api.changePlatforms(id,request)
  assert.equal((await api.readDocument(id,file)).content,doc.content)
  const incomplete=await app.prepareItems(id,version,targets)
  assert.equal(incomplete.issues.length,1)
  assert.equal(incomplete.issues[0].params.path,'bedrock')
  assert.match(JSON.stringify(incomplete.issues),/errors.bindIcon/)
  assert.equal(card(jar(incomplete,'forge'))[0].tab,'combat')
  const png=new PNG({width:16,height:16});png.data.fill(255)
  const icon=await api.importAsset(id,{name:'legacy.png',stem:'legacy',options:{kind:'texture',folder:'items'},
    data:PNG.sync.write(png).toString('base64'),importsHash:(await api.catalog(id)).importsHash})
  const key=await api.registerIcon(id,icon,(await api.catalog(id)).atlasHash,false)
  for(const target of [file,tool]){
    const d=await api.readDocument(id,target)
    const value=patch(d.content,['minecraft:item','components','minecraft:icon'],key,target)
    assert.equal((await api.saveDocument(id,target,value,d.hash)).status,'saved')
  }
  const result=await app.prepareItems(id,version,targets)
  assert.deepEqual(result.issues,[])
  assert.equal(card(jar(result,'forge'))[0].tab,'combat')
  assert.equal((await snapshot()).content.get(old.id).properties.scope,'common')
  assert.equal((await snapshot()).content.get(other.id).properties.scope,undefined)
})

test('a user recipe named after its result keeps its own platform when the item expands to common',async t=>{
  const {api,id}=await fixture(t,'java')
  const item=await api.createContent(id,{...spec,creationScope:'java'})
  const recipe=await api.createContent(id,{kind:'recipe',id:spec.id+'_craft',language:'js',name:'',recipe:'shapeless',creationScope:'java',recipeExample:false})
  const doc=await api.readDocument(id,recipe),obj=JSON.parse(doc.content)
  Object.assign(obj['minecraft:recipe_shapeless'],{ingredients:[{item:'minecraft:apple'}],result:{item:spec.id}})
  assert.equal((await api.saveDocument(id,recipe,JSON.stringify(obj),doc.hash)).status,'saved')
  const cat=await api.catalog(id)
  await api.changePlatforms(id,{revision:cat.platformRevision,ids:[cat.platforms.find(r=>r.path===item).id],preview:false,setting:{scope:'common'}})
  const rows=(await api.catalog(id)).platforms
  assert.equal(rows.find(r=>r.path===item).scope,'common')
  assert.equal(rows.find(r=>r.path===recipe).scope,'java')
})

test('direct Java creation isolates item and atlas without creating a recipe',async t=>{
  const {api,app,id,snapshot}=await fixture(t)
  const before=await snapshot()
  const path=await api.createContent(id,{...spec,creationScope:'java'})
  const cat=await api.catalog(id)
  assert.equal(cat.platforms.find(r=>r.path===path).scope,'java')
  assert(!cat.platforms.some(r=>r.kind==='recipe'))
  assert.equal(cat.platforms.find(r=>r.kind==='texture').scope,'java')
  const result=await app.prepareItems(id,version,targets)
  assert.deepEqual(result.issues,[])
  const archive=unzipSync(result.files[0].bytes)
  assert(!unzipSync(archive['BP.mcpack'])[path.slice(3)])
  const rp=unzipSync(archive['RP.mcpack'])
  assert(!rp['textures/items/berry.png'])
  if(rp['textures/item_texture.json'])assert.doesNotMatch(Buffer.from(rp['textures/item_texture.json']).toString(),/ml_items_berry/)
  await api.changePlatforms(id,{revision:cat.platformRevision,ids:[cat.platforms.find(r=>r.path===path).id],
    setting:{scope:'common'},preview:false})
  assert.equal((await api.catalog(id)).platforms.find(r=>r.kind==='texture').scope,'common')
  assert.equal((await app.prepareItems(id,version,targets)).files.length,4)
  await api.projectHistory(id,'undo')
  await api.projectHistory(id,'undo')
  assert.deepEqual([...(await snapshot()).profiles.keys()].sort(),[...before.profiles.keys()].sort())
  assert(!(await api.catalog(id)).platforms.some(r=>r.path===path))
})

test('Worldgen Bedrock batches skip unloaded chunks, respect builds, and keep negative chunk markers after reload',()=>{
  const {populate}=require(out+'/platforms/bedrock/worldgen')
  const {resolveTerrain}=require(out+'/worldgen/terrain')
  const {createSampler}=require(out+'/worldgen/sampler')
  const plan=resolveTerrain({mode:'flat',base:2,layers:[{block:'minecraft:stone',depth:3}]})
  const data=new Map(),occupied=new Map([['-2/2/-1','build']])
  const each=(v,fn)=>{
    for(let x=v.a.x;x<=v.b.x;x++)for(let y=v.a.y;y<=v.b.y;y++)fn(x+'/'+y+'/'+v.a.z)
  }
  let loaded=false,tick,calls=0,filtered=0
  const dimension={
    id:'demo:sky',
    getBlock:({x,z})=>loaded&&x===-16&&z===-16?{}:undefined,
    containsBlock(v){let found=false;each(v,k=>found ||= occupied.has(k));return found},
    fillBlocks(v,block,options){
      calls++
      if(options){assert.deepEqual(options.blockFilter.includeTypes,['minecraft:air']);filtered++}
      each(v,k=>{if(!options||!occupied.has(k))occupied.set(k,block)})
    }
  }
  const world={getAllPlayers:()=>Array(2).fill({dimension,location:{x:-0.1,z:-0.1,y:4}}),
    getDynamicProperty:k=>data.get(k),setDynamicProperty:(k,v)=>data.set(k,v)}
  const start=()=>populate(world,{runInterval:f=>{tick=f}},class {constructor(a,b){this.a=a;this.b=b}},createSampler,[{id:dimension.id,plan,min:-64}])
  start()
  tick()
  assert.equal(calls,0)
  loaded=true
  for(let i=0;i<60;i++)tick()
  assert.equal(calls,16)
  assert.equal(filtered,1)
  assert.equal(occupied.size,16*16*3)
  assert.equal(occupied.get('-2/2/-1'),'build')
  assert.equal(data.get('mlwg/demo:sky/-1/-1')[1023],'1')
  occupied.delete('-1/2/-1')
  start()
  tick()
  assert.equal(calls,16)
  assert(!occupied.has('-1/2/-1'))
})

test('New terrain fits compact and elevated dimensions without changing standard defaults',()=>{
  const {initialTerrain,terrainIssue,resolveTerrain}=require(out+'/worldgen/terrain')
  for(const mode of ['flat','hills','islands']){
    assert.deepEqual(initialTerrain(mode),{mode})
    for(const bounds of [[-512,-496],[0,32],[96,256],[496,512]]){
      const plan=initialTerrain(mode,bounds)
      assert.equal(terrainIssue(plan,bounds,'common'),undefined)
      assert(resolveTerrain(plan).layers.every(layer=>layer.depth>0))
    }
  }
  assert.deepEqual(initialTerrain('noise',[0,16]),{mode:'noise'})
})

test('Worldgen configuration checks reference IDs, coordinates, provider scope and placement bounds',()=>{
  const {terrainIssue,resolveTerrain}=require(out+'/worldgen/terrain')
  const {createSampler}=require(out+'/worldgen/sampler')
  const issue=p=>terrainIssue(p,[-64,320],'common')
  assert(issue({mode:'noise'}))
  assert(issue({mode:'hills',java:{preset:'nether'}}))
  assert(issue({mode:'hills',layers:[{block:'minecraft:missing',depth:1}]}))
  assert(issue({mode:'flat',scale:64}))
  assert(issue({mode:'hills',ores:[{block:'minecraft:iron_ore',replace:'minecraft:sand',minY:0,maxY:32,scale:7,threshold:0.8}]}))
  const feature={spacing:8,chance:1,parts:[{x:0,y:1,z:0,width:1,height:4,length:1,block:'minecraft:oak_log'}]}
  const plan={mode:'flat',base:72,seed:558,regions:[{threshold:0.01,biome:'minecraft:desert',surface:'minecraft:sandstone'}],
    caves:{scale:8,threshold:0},layers:[{block:'minecraft:grass_block',depth:1},{block:'minecraft:stone',depth:9}],
    ores:[{block:'minecraft:gold_ore',replace:'minecraft:stone',minY:66,maxY:71,scale:5,threshold:0}],features:[feature]}
  assert.equal(issue(plan),undefined)
  const runs=[]
  createSampler(resolveTerrain(plan),-64).column(4,4,(...row)=>runs.push(row))
  assert.deepEqual(runs,[[72,72,'minecraft:sandstone'],[71,71,'minecraft:gold_ore'],[73,76,'minecraft:oak_log']])
  feature.parts[0].width=5
  assert(issue(plan))
})

test('Worldgen projects export one shared plan with isolated noise dimensions and preserve references',async t=>{
  const {api,app,id}=await fixture(t,'common')
  const create=(name,generator,creationScope='common')=>api.createContent(id,{kind:'dimension',name,id:'mlsugar:'+name,language:'js',creationScope,generator})
  await create('isles','islands')
  await create('low','flat')
  await create('native','noise','java')
  await assert.rejects(create('invalid','noise'))
  const cat=await api.catalog(id)
  const resource=name=>cat.platforms.find(r=>r.key==='mlsugar:'+name)
  const path=resource('isles').path
  const key=['minecraft:dimension','modlattice:worldgen']
  const config={mode:'islands',seed:-3,base:103,regions:[{threshold:0.5,biome:'minecraft:desert',surface:'minecraft:sand'}],
    java:{skylight:false,structures:true,fixedTime:5000}}
  const before=await api.readDocument(id,path)
  await api.saveDocument(id,path,patch(before.content,key,config,path),before.hash)
  const batch=await app.prepareItems(id,version,targets)
  assert.equal(batch.files.length,4,JSON.stringify(batch.issues))
  const bp=unzipSync(unzipSync(batch.files.find(f=>f.name.endsWith('.mcaddon')).bytes)['BP.mcpack'])
  assert(!Object.keys(bp).some(k=>k.includes('native.json')))
  assert(!json(bp[path.slice(3)])[key[0]][key[1]])
  assert.match(Buffer.from(bp['scripts/main.js']).toString(),/modlattice_terrain/)
  assert.match(Buffer.from(bp['scripts/modlattice_terrain.js']).toString(),/"seed":-3/)
  assert(json(bp['manifest.json']).modules.some(m=>m.entry==='scripts/main.js'))
  for(const loader of loaders){
    const files=jar(batch,loader)
    const gen=name=>json(files['data/mlsugar/dimension/'+name+'.json']).generator
    assert.equal(gen('isles').terrain.seed,-3)
    assert.equal(gen('isles').biome_source.type,'modlattice_items:terrain')
    assert.equal(gen('isles').structures,true)
    assert.equal(gen('low').type,'minecraft:flat')
    assert.equal(gen('native').type,'minecraft:noise')
    assert.equal(json(files['data/mlsugar/dimension_type/isles.json']).fixed_time,5000)
  }
  const updated=await api.readDocument(id,path)
  assert.deepEqual(JSON.parse(updated.content)[key[0]][key[1]],config)
  const revision=(await api.catalog(id)).platformRevision
  await assert.rejects(api.changePlatforms(id,{revision,ids:[resource('native').id],setting:{scope:'common'},preview:false}))
  await api.saveDocument(id,path,patch(updated.content,[...key,'seed'],27,path),updated.hash)
  const rebuilt=await app.prepareItems(id,version,targets)
  assert.equal(json(jar(rebuilt,'fabric')['data/mlsugar/dimension/isles.json']).generator.terrain.seed,27)
})

test('platform converters cover playable families, named references, data pack registries and rig sampling',async t=>{
  const {api,app,id,snapshot}=await fixture(t)
  await api.createContent(id,spec)
  for(const kind of ['entity','block','recipe','biome','dimension','trade','loot','particle']){
    await api.createContent(id,{kind,name:'Sunny',id:['trade','loot'].includes(kind)?'event':'mlsugar:'+kind+'1',language:'ts',
      creationScope:'common',...kind==='entity'?{entityPreset:'friendly',withClient:true}:{},
      ...kind==='recipe'?{recipe:'shaped',recipeExample:true}:{}})
  }
  const model={format_version:'1.12.0','minecraft:geometry':[{description:{identifier:'geometry.sunny',texture_width:16,texture_height:16},
    bones:[{name:'root',pivot:[0,4,0],cubes:[{origin:[-4,0,-4],size:[8,8,8],uv:[0,0]}]}]}]}
  const animation={format_version:'1.8.0',animations:{'animation.sunny.wave':{loop:true,animation_length:1,
    bones:{root:{rotation:{'0':[0,0,0],'0.5':[0,45,0],'1':[0,0,0]}}}}}}
  for(const [kind,asset] of Object.entries({model,animation})){
    await api.importAsset(id,{name:kind+'.json',stem:'demo_'+kind,options:{kind,folder:''},
      data:Buffer.from(JSON.stringify(asset)).toString('base64'),importsHash:(await api.catalog(id)).importsHash})
  }
  const catalog=await api.catalog(id)
  const ref=kind=>catalog.platforms.find(r=>r.kind===kind&&(kind!=='texture'||r.path.includes('/items/'))).id
  const bind=async(kind,links)=>api.changePlatforms(id,{revision:(await api.catalog(id)).platformRevision,
    ids:[ref(kind)],setting:{scope:'common',links},preview:false})
  await bind('dimension',{biome:ref('biome')})
  await assert.rejects(bind('entity',{model:ref('texture')}))
  await bind('entity',{model:ref('model'),texture:ref('texture'),animation:ref('animation'),loot:ref('loot')})
  const result=await app.prepareItems(id,version,targets)
  assert.deepEqual(result.issues,[])
  for(const loader of loaders){
    const files=jar(result,loader),metadata=json(files['modlattice/items-v1.json'])
    assert.equal(metadata.blocks[0].tab,'building_blocks')
    assert.equal(metadata.trades[0].sell,'minecraft:bread')
    assert.equal(metadata.particles[0].name,'particle1')
    assert(!('frames' in metadata.entities[0].rig.bones[0]))
    assert(metadata.entities[0].rig.motion.clips[0].tracks.length>0)
    assert.equal(json(files['data/mlsugar/dimension/dimension1.json']).generator.settings.biome,'mlsugar:biome1')
    for(const key of ['worldgen/biome/biome1','recipe/recipe1','dimension_type/dimension1','loot_table/event','loot_table/entities/entity1'])
      assert(files['data/mlsugar/'+key+'.json'],key)
    for(const key of ['particles/particle1.json','items/block1.json','blockstates/block1.json','textures/entity/entity1.png'])
      assert(files[asset+key],key)
  }
  const {bakeRig}=require(out+'/platforms/bedrock/workspace/rig')
  const bad=structuredClone(animation)
  bad.animations['animation.sunny.wave'].bones.root.rotation=['q.life_time',0,0]
  assert(bakeRig(model,bad,f=>{throw Error(f)}).motion)
  bad.animations['animation.sunny.wave'].bones.root.rotation=['q.unmapped_query',0,0]
  assert.throws(()=>bakeRig(model,bad,f=>{throw Error(f)}),/unmapped_query/)
  const latest=await snapshot()
  assert.equal(latest.content.get(ref('entity')).references.find(e=>e.role==='java/animation').target,ref('animation'))
})

test('one transaction, stable UUIDs, translation edits, four outputs, no edits from switching targets',async t=>{
  const {api,id,root,app,snapshot}=await fixture(t)
  const legacy=await snapshot()
  assert.deepEqual([...legacy.profiles.keys()].sort(),['debug','java-fabric','java-forge','java-neoforge','release'])
  const file=await api.createContent(id,spec)
  const initial=await snapshot()
  const common=s=>[...s.content.values(),...s.assets.values()].filter(r=>r.properties.scope==='common')
  const records=common(initial), item=records.find(r=>r.kind==='item')
  assert.equal(records.length,2)
  assert.equal(item.references.find(r=>r.role==='icon').target,records.find(r=>r.kind==='texture').id)
  assert(![...initial.content.values()].some(r=>r.kind==='recipe'))
  assert.equal(initial.profiles.size,5)
  await api.projectHistory(id,'undo')
  assert.deepEqual([...(await snapshot()).hashes].sort(),[...legacy.hashes].sort())
  await api.projectHistory(id,'redo')
  assert.deepEqual([...(await snapshot()).hashes].sort(),[...initial.hashes].sort())
  const before=await app.prepareItems(id,version,targets)
  assert.deepEqual(before.issues,[])
  const loc=await api.projectLocalization(id)
  const row=loc.rows.find(r=>r.bindings.some(b=>b.identifier===spec.id))
  await api.saveProjectLocalization(id,{revision:loc.revision,locales:['en-US','zh-CN'],newKeys:[],
    cells:[{row:row.id,locale:'zh-CN',value:'莓果糖'},{row:row.id,locale:'en-US',value:'Berry Candy'}]})
  await assert.rejects(before.verify())
  const doc=await api.readDocument(id,file)
  const content=patch(doc.content,['minecraft:item','components','minecraft:food','nutrition'],6,file)
  assert.equal((await api.saveDocument(id,file,content,doc.hash)).status,'saved')
  const after=await snapshot()
  await api.closeProject(id)
  const reopened=await api.openProject(root)
  assert.deepEqual((await api.catalog(reopened.id)).commonItems,[spec.id])
  const batch=await app.prepareItems(reopened.id,version,targets)
  assert.equal(batch.files.length,4)
  assert.deepEqual(batch.issues,[])
  const addon=unzipSync(batch.files[0].bytes), bp=unzipSync(addon['BP.mcpack']), rp=unzipSync(addon['RP.mcpack'])
  assert.equal(json(bp['items/mlsugar_berry.json'])['minecraft:item'].components['minecraft:food'].nutrition,6)
  assert.match(Buffer.from(rp['texts/zh_CN.lang']).toString(),/莓果糖/)
  assert(!Object.keys(bp).some(path=>path.startsWith('recipes/')))
  for(const loader of loaders) {
    const files=jar(batch,loader)
    assert.equal(card(files)[0].food.nutrition,6)
    assert.equal(json(files[asset+'lang/zh_cn.json'])['item.mlsugar.berry'],'莓果糖')
    assert.equal(json(files[asset+'lang/en_us.json'])['item.mlsugar.berry'],'Berry Candy')
    assert.deepEqual(files[asset+'textures/item/berry.png'],rp['textures/items/berry.png'])
    assert(!Object.keys(files).some(path=>path.startsWith('data/mlsugar/recipe/')))
    const runtime=unzipSync(files[Object.keys(files).find(n=>n.endsWith('modlattice_items.jar'))])
    assert(Object.keys(runtime).some(n=>n.endsWith('/Visuals$Rig.class')))
    assert(!Object.keys(runtime).some(n=>n.includes('lab/')))
  }
  const build=javaItems()
  for(let n=0;n<100;n++){
    const loader=loaders[n%3]
    const result=await build(after,loader,()=>portableContent(after,loader))
    assert.deepEqual(result.bytes,batch.files[n%3+1].bytes)
    if(n>=3)assert.equal(result.stats.hits,1)
  }
  assert.deepEqual([...(await snapshot()).hashes].sort(),[...after.hashes].sort())
})
test('same label, separate textures, rebinding through an imported asset and no accidental Bedrock-only export to Java',async t=>{
  const {api,app,id}=await fixture(t)
  const file=await api.createContent(id,spec)
  await api.createContent(id,{...spec,id:'mlsugar:gem',itemPreset:'plain'})
  await api.createContent(id,{kind:'item',language:'js',id:'mlsugar:native',name:'Candy',creationScope:'bedrock'})
  const files=jar(await app.prepareItems(id,version,['fabric']),'fabric')
  assert.deepEqual(card(files).map(i=>i.name).sort(),['berry','gem'])
  assert.notDeepEqual(files[asset+'textures/item/berry.png'],files[asset+'textures/item/gem.png'])
  const png=new PNG({width:16,height:16})
  png.data.fill(0xf0)
  const texture=await api.importAsset(id,{name:'snow.png',stem:'snow',options:{kind:'texture',folder:'items'},
    data:PNG.sync.write(png).toString('base64'),importsHash:(await api.catalog(id)).importsHash})
  const key=await api.registerIcon(id,texture,(await api.catalog(id)).atlasHash,false)
  const doc=await api.readDocument(id,file)
  const updated=patch(doc.content,['minecraft:item','components','minecraft:icon'],key,file)
  assert.equal((await api.saveDocument(id,file,updated,doc.hash)).status,'saved')
  const next=jar(await app.prepareItems(id,version,['fabric']),'fabric')
  assert.deepEqual(PNG.sync.read(Buffer.from(next[asset+'textures/item/berry.png'])).data,png.data)
  assert.deepEqual(next[asset+'textures/item/gem.png'],files[asset+'textures/item/gem.png'])
})
test('extension overrides and scopes are loader-local, incremental and fresh agree, damaged target stays isolated',async t=>{
  const {root,api,app,id,folder}=await fixture(t)
  await api.createContent(id,spec)
  const recipePath=await api.createContent(id,{kind:'recipe',id:'mlsugar:berry_craft',name:'',language:'js',recipe:'shapeless',recipeExample:true})
  await api.closeProject(id)
  const store=await openProject(root)
  const item=[...store.snapshot.content.values()].find(r=>r.key===spec.id)
  const path='extensions/java-fabric/'+item.id+'.json'
  const build=javaItems()
  const emit=(loader,fresh=false)=>build(store.snapshot,loader,()=>portableContent(store.snapshot,loader),fresh)
  const forge=await emit('forge')
  for(const stack of [16,18,undefined]) {
    await store.commit('stack',[stack ? {path,value:{itemV1:{maxStackSize:stack}}} : {path,remove:true}])
    const next=await emit('fabric')
    assert.equal(card(unzipSync(next.bytes))[0].stack,stack??64)
    assert.deepEqual(next.bytes,(await emit('fabric',true)).bytes)
    const other=await emit('forge')
    assert.equal(other.stats.hits,1)
    assert.deepEqual(other.bytes,forge.bytes)
  }
  await store.commit('invalid',[{path,value:{itemV1:{maxStackSize:1000}}}])
  const again=await api.openProject(root)
  const result=await app.prepareItems(again.id,version,targets)
  assert.equal(result.issues.length,1)
  assert.equal(result.files.length,3)
  assert(!result.files.some(f=>f.name.includes('fabric')))
  await api.closeProject(again.id)
  const recipe=[...store.snapshot.content.values()].find(r=>r.kind==='recipe')
  const scoped={...recipe,properties:{...recipe.properties,scope:'java',loaders:['forge']}}
  assert.deepEqual(targets.filter(k=>applies(scoped,k)),['forge'])
  await store.commit('private',[{path:'content/'+recipe.id+'.json',value:scoped}])
  assert.equal(portableContent(store.snapshot,'neoforge').recipes.length,0)
  assert.equal(portableContent(store.snapshot,'forge').recipes.length,1)
  const be=bedrockWorkspace(store,folder)
  assert(!(await be.build()).files.has(recipePath))
  const addon=unzipSync((await be.package('release',{request:'addon'})).bytes)
  assert(!unzipSync(addon['BP.mcpack'])[recipePath.slice(3)])
  assert.deepEqual(store.snapshot.content.get(recipe.id).properties.loaders,['forge'])
})

test('Loot conversion retains pool and entry conditions, nested functions and zero bounds',()=>{
  const {portableLoot}=require(out+'/platforms/bedrock/workspace/portableLoot')
  const convert=entry=>portableLoot({pools:[{rolls:{min:0,max:2},bonus_rolls:0.5,
    conditions:[{condition:'killed_by_player'}],functions:[{function:'furnace_smelt'}],entries:[entry]}]},
    id=>id,field=>{throw Error(field)})
  const entry={type:'item',name:'minecraft:apple',quality:-1,conditions:[{condition:'random_chance_with_looting',chance:0.1,looting_multiplier:0.1}],
    functions:[{function:'minecraft:set_count',count:{min:0,max:3},conditions:[{condition:'random_chance',chance:0.5}]},
      {function:'looting_enchant',count:{min:0,max:1},limit:5}]}
  const pool=convert(entry).pools[0],item=pool.entries[0]
  assert.deepEqual(pool.rolls,{type:'minecraft:uniform',min:0,max:2})
  assert.equal(pool.bonus_rolls,0.5)
  assert.equal(pool.conditions[0].condition,'minecraft:killed_by_player')
  assert.equal(pool.functions[0].function,'minecraft:furnace_smelt')
  assert.equal(item.quality,-1)
  assert.equal(item.conditions[0].enchanted_chance.base,0.2)
  assert.equal(item.functions[0].conditions[0].chance,0.5)
  assert.equal(item.functions[0].count.min,0)
  assert.equal(item.functions[1].function,'minecraft:enchanted_count_increase')
  assert.equal(item.functions[1].limit,5)
  assert.throws(()=>convert({...entry,conditions:[{condition:'unknown'}]}),/loot condition unknown/)
  assert.throws(()=>convert({...entry,functions:[{function:'set_count',count:{min:2,max:1}}]}),/loot number/)
})
