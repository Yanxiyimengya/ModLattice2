const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path')
const {unzipSync}=require('fflate')
const {fixture}=require('./fixture.cjs')
const {javaVersions,javaTarget,gameVersion}=require('../../dist-electron/application/itemTargets')
const {lowerResources}=require('../../dist-electron/platforms/java/portable')
const {javaItems}=require('../../dist-electron/platforms/java/items')
const json=bytes=>JSON.parse(Buffer.from(bytes))
const output=path.resolve(__dirname,'../.output')
test('runtime pins persist per loader, survive reopening, and leave the export default untouched',async t=>{
  fs.mkdirSync(output,{recursive:true})
  const {app,id,version,project}=await fixture(fs.mkdtempSync(output+'/targets-'),true)
  t.after(()=>app.dispose())
  const call=(payload,session=id)=>app.api.runtime(session,payload)
  const configure=(loader,mc,previous=gameVersion)=>call({
    type:'configure',target:'java:'+loader,version:previous,settings:{minecraft:mc},
  })
  const inspect=async(session=id)=>(await call({type:'inspect'},session)).targets.filter(t=>t.platform==='Java')
  for(const target of await inspect()){
    assert.equal(target.version,gameVersion)
    assert.deepEqual(target.fields.find(f=>f.key==='minecraft').options.map(o=>o.value),
      javaVersions.filter(v=>javaTarget(v).loaders[target.id.slice(5)]))
  }
  const {configuredTarget}=await configure('forge','1.12.2')
  assert.equal(configuredTarget.version,'1.12.2')
  assert.equal(configuredTarget.instance,javaTarget('1.12.2').loaders.forge)
  await assert.rejects(configure('forge','1.16.5'))
  await assert.rejects(configure('forge','../other','1.12.2'))
  await assert.rejects(configure('fabric','1.12.2'))
  await assert.rejects(configure('neoforge','1.19.2'))
  await configure('fabric','1.16.5')
  const batch=await app.prepareItems(id,version,['fabric'])
  assert.ok(batch.files[0].name.endsWith('-'+gameVersion+'.jar'))
  await app.api.closeProject(id)
  const opened=await app.api.openProject(project)
  const targets=await inspect(opened.id)
  assert.equal(targets.find(t=>t.id==='java:forge').version,'1.12.2')
  assert.equal(targets.find(t=>t.id==='java:fabric').version,'1.16.5')
  assert.equal(targets.find(t=>t.id==='java:neoforge').version,gameVersion)
  const {state}=await call({type:'build',target:'java:fabric',inputs:[]},opened.id)
  assert.equal(state.phase,'complete',JSON.stringify(state.issue))
  assert.equal(state.profile.version,'1.16.5')
  assert.equal(state.info.instance,javaTarget('1.16.5').loaders.fabric)
})
test('one workspace switches versions, isolation, exact loader metadata and deterministic exports',async t=>{
  fs.mkdirSync(output,{recursive:true})
  const {app,id,version}=await fixture(fs.mkdtempSync(output+'/multi-'),true)
  t.after(()=>app.dispose())
  const exported=new Map()
  for(const mc of [...javaVersions,...javaVersions.slice().reverse()]){
    const pin=javaTarget(mc),loaders=Object.keys(pin.loaders)
    const batch=await app.prepareItems(id,version,loaders,mc)
    assert.deepEqual(batch.issues,[])
    assert.equal(batch.files.length,loaders.length)
    for(const {name,bytes,target} of batch.files){
    assert.equal(name,'mlsugar-'+target+'-'+mc+'.jar')
    const artifact=batch.artifacts.find(a=>a.target===target)
    assert.ok(artifact.requires.includes('Minecraft '+mc))
    const files=unzipSync(bytes)
    let runtime
    const single=target==='forge'&&pin.pack<8
    if(target==='fabric'){
    const metadata=json(files['fabric.mod.json'])
    assert.equal(metadata.depends.minecraft,mc)
    assert.equal(metadata.depends.java,'>='+pin.java)
    assert.equal(metadata.depends[pin.pack<8?'fabric':'fabric-api'],'>='+pin.api)
    runtime=unzipSync(files[metadata.jars[0].file])
    assert.equal(json(runtime['fabric.mod.json']).depends.minecraft,mc)
    }else{
      const neo=target==='neoforge'&&mc!=='1.20.1'
      if(mc==='1.12.2')assert.equal(json(files['mcmod.info'])[0].mcversion,mc)
      else {
        const toml=Buffer.from(files['META-INF/'+(neo?'neoforge.':'')+'mods.toml']).toString()
        assert(toml.includes('versionRange="['+mc+']"'))
        assert(toml.includes('versionRange="['+pin.loaders[target]+']"'))
      }
      runtime=single?files:unzipSync(files[json(files['META-INF/jarjar/metadata.json']).jars[0].path])
      if(pin.classic)assert(runtime['org/modlattice/portable/p_mlsugar/ForgeContent.class'])
      if(single&&!pin.classic&&mc!=='1.14.4')assert.equal(json(runtime['mlsugar.player.json']).package,'org.modlattice.items.p_mlsugar.mixin')
      if(single&&mc==='1.14.4')assert(!runtime['mlsugar.player.json'])
    }
    for(const cls of ['ScriptVM','ScriptProtocol','ScriptNetwork','ClientScripts','Terrain',...pin.classic?['ClassicScripts','ClassicWorld']:['ScriptCommands','ScriptEvents']]){
      assert(runtime['org/modlattice/'+(pin.classic?'portable/':'items/')+(single?'p_mlsugar/':'')+cls+'.class'],target+' '+mc+' '+cls)
    }
    assert(Object.keys(runtime).some(f=>f.endsWith('.class')))
    for(const [key,file] of Object.entries(runtime))if(key.endsWith('.class')){
      assert.equal(Buffer.from(file).readUInt16BE(6),44+pin.java)
      assert(!key.includes('Check.class'))
      assert(!Buffer.from(file).includes('ml_channel_anchor'))
      assert(!Buffer.from(file).includes('ml_project_anchor'))
    }
    const modern=mc===gameVersion
    const root=pin.pack===3?'assets/mlsugar/':'data/mlsugar/'
    const recipe=json(files[root+(pin.pack>=34?'recipe':'recipes')+'/recipe1.json'])
    assert.deepEqual(recipe.key['#'],modern?'minecraft:oak_planks':pin.pack===3?{item:'minecraft:planks',data:0}:{item:'minecraft:oak_planks'})
    assert.equal(recipe.result[pin.pack>=34?'id':'item'],'minecraft:crafting_table')
    const loot=json(files[root+(pin.pack>=34?'loot_table':'loot_tables')+'/entities/entity1.json'])
    if(pin.classic)assert.equal(loot.pools[0].name,'pool_0')
    if(mc==='1.12.2')assert.equal(json(files['assets/mlsugar/blockstates/block1.json']).variants.normal.model,'mlsugar:block1')
    assert.equal(loot.pools[0].entries[0][pin.pack>=34?'value':'name'],'mlsugar:event')
    assert.equal(!!files['assets/mlsugar/items/berry.json'],modern)
    if(!modern)assert.equal(json(files['assets/mlsugar/models/item/block1.json']).parent,'mlsugar:block/block1')
    const manifest=json(files[single?'modlattice/mlsugar.json':'modlattice/items-v1.json'])
    assert.equal(manifest.trades[0].sell,'mlsugar:berry')
    const custom=manifest.entities.find(e=>e.name==='entity1')
    const blank=manifest.entities.find(e=>e.name==='blank')
    assert.ok(custom.rig.motion.clips.length)
    assert.ok(custom.stroll>0&&custom.look>0)
    assert.equal(blank.speed,0)
    for(const key of ['melee','float','stroll','look'])assert.equal(blank[key],undefined)
    assert.equal(blank.spawnEgg,'blank_spawn_egg')
    assert.equal(blank.rig.bones.length,1)
    assert.ok(files['assets/mlsugar/textures/entity/blank.png'])
    // Check the actual remapped classes shipped in each JAR, including both
    // per-species classes generated for classic Forge.
    const actors=Object.keys(runtime).filter(k=>/(?:Items\$Actor|ForgeContent\$Species\d+)\.class$/.test(k))
    assert.equal(actors.length,pin.classic?2:1)
    const base=target==='fabric'?'class_1314':pin.classic?'entity/EntityCreature':
      pin.java===8?'entity/CreatureEntity':'world/entity/PathfinderMob'
    for(const actor of actors)assert.ok(Buffer.from(runtime[actor]).includes('net/minecraft/'+base),actor+' '+mc)
    if(pin.pack<6){
      assert.equal(manifest.dimensions[0].biome,'mlsugar:biome1')
      assert.equal(manifest.biomes[0].name,'biome1')
      assert(!files['data/mlsugar/dimension/dimension1.json'])
    }else assert.equal(json(files['data/mlsugar/dimension/dimension1.json']).generator.settings.biome,'mlsugar:biome1')
    if(exported.has(name))assert.equal(artifact.hash,exported.get(name))
    exported.set(name,artifact.hash)
    }
  }
  assert.equal(new Set(exported.values()).size,javaVersions.reduce((count,mc)=>count+Object.keys(javaTarget(mc).loaders).length,0))
  const unsupported=await app.prepareItems(id,version,['fabric','neoforge'],'1.12.2')
  assert.equal(unsupported.files.length,0)
  assert.equal(unsupported.issues.length,2)
  await assert.rejects(app.prepareItems(id,version,['fabric'],'1.16.4'))
  await assert.rejects(javaItems()({},'fabric',()=>{},false,'../../invalid'))
})
test('unsupported classic event is diagnosed in the script without disabling modern exports',async t=>{
  fs.mkdirSync(output,{recursive:true})
  const {app,id,version}=await fixture(fs.mkdtempSync(output+'/classic-'),true)
  t.after(()=>app.dispose())
  const source=['// @modlattice java','import {world} from "@minecraft/server";',
    'world.afterEvents.entityDie.subscribe(e=>world.sendMessage("died"));'].join('\n')
  await app.api.createContent(id,{kind:'script',id:'limited',name:'limited',language:'ts',source})
  for(const mc of ['1.12.2','1.13.2']){
    const result=await app.prepareItems(id,version,['forge'],mc)
    assert.equal(result.files.length,0)
    assert.ok(JSON.stringify(result.issues).includes(mc))
    assert.match(JSON.stringify(result.issues),/entityDie/)
  }
  const modern=await app.prepareItems(id,version,['forge'],'1.16.5')
  assert.deepEqual(modern.issues,[])
  assert.equal(modern.files.length,1)
})
test('incompatible content is blocked before packaging instead of disappearing from the jar',()=>{
  const empty={namespace:'ml',items:[],recipes:[],families:{blocks:[],entities:[],particles:[],trades:[]}}
  for(const fields of [{particles:[{}]},{poses:{idle:{}}},{entities:[{name:'fx',effect:{}}]}]){
    assert.throws(()=>lowerResources('1.13.2',{...empty,families:{...empty.families,...fields}},{}))
  }
  const terrain={'data/ml/dimension/d.json':Buffer.from('{"generator":{"type":"modlattice_items:terrain"}}')}
  assert.throws(()=>lowerResources('1.13.2',empty,terrain))
  const newer={'data/ml/recipe/s.json':Buffer.from('{"ingredients":["minecraft:mace"],"result":{"id":"minecraft:apple","count":1}}')}
  assert.throws(()=>lowerResources('1.20.1',empty,newer))
})
test('legacy loot and shapeless recipes are translated recursively',()=>{
  const files={
    'data/ml/recipe/a.json':Buffer.from('{"ingredients":["minecraft:apple","minecraft:apple"],"result":{"id":"ml:jam","count":2}}'),
    'data/ml/loot_table/a.json':Buffer.from(JSON.stringify({pools:[{rolls:{type:'minecraft:uniform',min:1,max:3},conditions:[
      {condition:'minecraft:random_chance_with_enchanted_bonus',unenchanted_chance:.5,enchanted_chance:{per_level_above_first:.125}}
    ]}]}))
  }
  lowerResources('1.16.5',{namespace:'ml',items:[],families:{blocks:[],entities:[],particles:[],trades:[]}},files)
  const recipe=json(files['data/ml/recipes/a.json'])
  assert.deepEqual(recipe.ingredients,[{item:'minecraft:apple'},{item:'minecraft:apple'}])
  assert.deepEqual(recipe.result,{item:'ml:jam',count:2})
  const pool=json(files['data/ml/loot_tables/a.json']).pools[0]
  assert.deepEqual(pool.rolls,{min:1,max:3})
  assert.equal(pool.conditions[0].condition,'minecraft:random_chance_with_looting')
  assert.equal(pool.conditions[0].looting_multiplier,.125)
})
test('old registries reject missing names and 1.12 uses explicit metadata across recipes, trades, loot and layers',()=>{
  const common={namespace:'ml',items:[],families:{blocks:[],entities:[],particles:[],trades:[]}}
  const recipe=(id)=>Buffer.from(JSON.stringify({ingredients:[id],result:{id:'minecraft:apple',count:1}}))
  for(const v of ['1.12.2','1.13.2','1.21.1']){
    assert.throws(()=>lowerResources(v,common,{'data/ml/recipe/x.json':recipe('minecraft:pale_oak_planks')}))
  }
  const files={
    'modlattice/items-v1.json':Buffer.from('{"scripts":[{}],"trades":[{"buy":"minecraft:spruce_planks","sell":"minecraft:red_wool"}]}'),
    'data/ml/recipe/x.json':recipe('minecraft:polished_andesite'),
    'data/ml/dimension/x.json':Buffer.from('{"generator":{"type":"minecraft:flat","settings":{"layers":[{"block":"minecraft:red_wool","height":1}]}}}'),
    'data/ml/loot_table/x.json':Buffer.from('{"pools":[{"entries":[{"type":"minecraft:item","name":"minecraft:red_wool"}]}]}')
  }
  lowerResources('1.12.2',common,files)
  assert.deepEqual(json(files['assets/ml/recipes/x.json']).ingredients,[{item:'minecraft:stone',data:6}])
  const manifest=json(files['modlattice/items-v1.json'])
  assert.deepEqual(manifest.trades[0],{buy:'minecraft:planks',buyData:1,sell:'minecraft:wool',sellData:14})
  assert.deepEqual(manifest.blockAliases.red_wool,['wool',14])
  assert.deepEqual(manifest.blockAliases.spruce_planks,['planks',1])
  assert.equal(manifest.blockAliases.red_bed,undefined)
  assert.deepEqual(manifest.dimensions[0].layers[0],{block:'minecraft:wool',height:1,data:14})
  const pool=json(files['assets/ml/loot_tables/x.json']).pools[0]
  assert.equal(pool.name,'pool_0')
  assert.equal(pool.entries[0].functions[0].data,14)
})
test('legacy build height and custom terrain reject invalid blocks, deposits and features',()=>{
  const content={namespace:'ml',items:[],families:{blocks:[],entities:[],particles:[],trades:[]}}
  const key='data/ml/dimension/isles.json'
  function project(extra){
    const terrain={mode:'islands',base:64,amplitude:24,layers:[{block:'minecraft:stone',depth:1}],...extra}
    const files={[key]:Buffer.from(JSON.stringify({generator:{type:'modlattice_items:terrain',min_y:-64,height:384,terrain}}))}
    lowerResources('1.16.5',content,files)
    return json(files[key]).generator
  }
  assert.equal(project({}).min_y,0)
  assert.equal(project({}).height,256)
  for(const extra of [{base:245},{seaLevel:-10},{ores:[{minY:-1,maxY:30}]},
    {regions:[{surface:'minecraft:sculk'}]},{features:[{parts:[{block:'minecraft:stone',y:165,height:7}]}]}]){
    assert.throws(()=>project(extra))
  }
})
