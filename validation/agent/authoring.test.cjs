'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const path=require('node:path'),fs=require('node:fs/promises'),os=require('node:os')
const {randomUUID,createHash}=require('node:crypto')
const {PNG}=require('pngjs')
const build=process.env.ML_KERNEL_OUT||path.resolve(__dirname,'../../dist-electron')
const mod=file=>require(path.join(build,file))
const {nativeWorkspace}=mod('workspace')
const {Harness,Catalog}=mod('agent/node/runtime')
const {RunWork,emptyActivity}=mod('agent/activity')
const {bedrockEditor}=mod('platforms/bedrock/agent/editor')
const {artworkPaths,readDelivery}=mod('artwork/workspace')
const {bindings}=mod('agent/mcp/bindings')

async function scratch(t){
  const dir=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'ml-agent-fixture-'))
  t.after(async()=>{assert.match(path.basename(dir),/^ml-agent-fixture-/);await fs.rm(dir,{recursive:true,force:true,maxRetries:3})})
  return dir
}
async function delivery(root,wrapped=false){
  const {deliveries}=await artworkPaths(root)
  const dir=path.join(deliveries,'spark-v1',wrapped?'spark.png':'')
  await fs.mkdir(dir,{recursive:true})
  const png=new PNG({width:16,height:16})
  png.data.fill(255)
  const data=PNG.sync.write(png)
  const manifest={format:'modellattice-delivery/1',id:'spark',rev:1,
    files:[{path:'spark.png',bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')}]}
  await fs.writeFile(path.join(dir,'spark.png'),data)
  await fs.writeFile(path.join(dir,'delivery.json'),JSON.stringify(manifest))
  return {dir,manifest}
}
test('single legacy PNG wrapper needs exact manifest, asset, version and checksum',async t=>{
  const root=await scratch(t)
  const {dir,manifest}=await delivery(root,true)
  const read=()=>readDelivery(root,'spark-v1')
  assert.equal((await read()).parts[0].slot,'texture')
  await fs.writeFile(path.join(dir,'delivery.json'),JSON.stringify({...manifest,rev:2}))
  await assert.rejects(read(),/delivery_revision_mismatch/)
  await fs.writeFile(path.join(dir,'delivery.json'),JSON.stringify(manifest))
  await fs.writeFile(path.join(dir,'spark.png'),'changed')
  await assert.rejects(read(),/checksum_mismatch/)
  await fs.unlink(path.join(dir,'delivery.json'))
  await assert.rejects(read(),/invalid_manifest/)
  await assert.rejects(readDelivery(root,'../spark-v1'),/invalid_folder/)
})
test('MCP wrapper preserves exact complex arguments and rejects undeclared envelope fields',()=>{
  const [row]=bindings({id:'test',name:'test',headers:{},env:{},disabled:[]},'1',
    [{name:'write',inputSchema:{type:'object',properties:{tool:{type:'string'},args:{type:'object',additionalProperties:true}},required:['tool','args']}}],{},()=>{},async()=>{throw Error()})
  const catalog=new Catalog([row.tool])
  const raw={tool:'create',args:{rev:'1',names:['one','two']}}
  assert.equal(catalog.normalize(row.tool.name,raw).argumentsJson,JSON.stringify(raw))
  const extra={...raw,unexpected:1}
  assert.deepEqual(catalog.normalize(row.tool.name,extra),extra)
  assert.throws(()=>row.tool.preview(extra,{}))
})
test('direct MCP string-list contracts decode JSON arrays but reject mixed or malformed rows',()=>{
  const [row]=bindings({id:'local',name:'ModelLattice',headers:{},env:{},disabled:[]},'1',
    [{name:'art_icon',inputSchema:{type:'object',additionalProperties:false,properties:{rows:{type:'array',minItems:1,maxItems:16,items:{type:'string',maxLength:16}}},required:['rows']}}],{},()=>{},async()=>{throw Error()})
  const catalog=new Catalog([row.tool])
  const list=rows=>catalog.normalize(row.tool.name,{rows}).rows
  assert.deepEqual(list('[".a.","aaa"]'),['.a.','aaa'])
  assert.equal(list('[".a.",0]'),'[".a.",0]')
  assert.equal(list('[".a.",'),'[".a.",')
  const decode=argumentsJson=>catalog.normalize(row.tool.name,{argumentsJson})
  assert.deepEqual(decode('{"rows":[".a."]}'),{rows:['.a.']})
  for(const raw of ['{"rows":["a"],"other":1}','{"rows":[9]}','{"rows":["a"],"rows":["b"]}'])
    assert.deepEqual(decode(raw),{argumentsJson:raw})
})
function scripted(turns){
  let n=0
  return {kind:'mock',id:'local-test',async *stream(){
    const batch=turns[n++]
    if(!batch)yield {type:'text',text:'Completed.'}
    else for(const [i,[name,input]] of batch.entries())yield {type:'call',call:{id:'c'+n+'-'+i,name,input}}
    yield {type:'end'}
  }}
}
async function setup(t,readback){
  const folder=await scratch(t)
  const app=nativeWorkspace(folder,new Set([folder]),new Set(),()=>{})
  t.after(()=>app.dispose())
  const {api}=app,session=await api.createProject(folder,{kind:'ice',name:'Arcana',namespace:'arcana',version:'1.26.70',type:'附加包',defaultScope:'common'})
  const id=session.id,identity={actor:'editor',session:randomUUID(),project:id}
  const docs=new Map(),goal='创建物品并制作图标'
  const policy=bedrockEditor({...app,current:app.view},{webTools:()=>[]})
  let saves=0
  const editor=await policy.bind({identity,session:id,current(){},permission:'autoReview',locale:'zh',receipts:new Map(),input:{goal,attachments:[]},
    document:async(file,change)=>{
      if(!change)return readback?readback(docs.get(file)):docs.get(file)
      const before=change.before
      assert.ok(change.applyAndSave)
      const saved=await api.saveDocument(id,app.vfs(id).path(file),change.replacement,before.disk,change.resources??true)
      assert.equal(saved.status,'saved')
      saves++
      const doc={...before,handle:before.handle||randomUUID(),text:saved.content??change.replacement,revision:before.revision+1,
        disk:saved.hash,dirty:false,diagnostics:{errors:0,warnings:0,other:0,lines:[]}}
      docs.set(file,doc)
      return doc
    },documents:async()=>({documents:[...docs.values()],busy:false,pending:{}})})
  const work=new RunWork(identity.session,emptyActivity(),new AbortController().signal,()=>{})
  const tools=await editor.tools({goal,workspace:true,images:[],files:[]},work)
  const harness=model=>new Harness({authority:editor.authority(identity,{read:true},async()=>assert.fail('unexpected review')),
    tools,model,domain:policy.domain,hint:policy.hint})
  const run=async(tool,input)=>{
    const report=await harness().start({goal,mode:'direct',tool,input})
    assert.equal(report.status,'succeeded',tool+' '+report.reason)
    return report.turns[0].outcomes[0].result.value
  }
  return {app,harness,run,session,tools,policy,docs,editor,identity,saves:()=>saves}
}
test('destructive cascade requires human review even on full access',()=>{
  const {automatic}=mod('agent/core/policy')
  for(const permission of ['autoReview','full','onDemand'])
    assert.equal(automatic({permission},{tool:'resource_delete',capability:'delete'}),false)
})
test('repeat limit survives intervening observations, keeps siblings, then stops',async t=>{
  const {harness}=await setup(t)
  const bad=['model_inspect',{resource:'RP/models/missing.geo.json'}]
  const read=['artwork_workspace',{}]
  const r=await harness(scripted([[bad],[read],[bad],[bad,read],[bad],[bad]])).start({mode:'react',goal:'Check a model'})
  assert.equal(r.status,'partial')
  assert.equal(r.turns.length,5)
  assert.equal(r.turns[3].outcomes[0].result.repeatBlocked,true)
  assert.equal(r.turns[3].outcomes[1].result.ok,true)
  assert.equal(r.turns[4].outcomes[0].result.repeatBlocked,true)
})
test('an interaction cannot be reported complete after creating only assets',async t=>{
  const {harness,policy}=await setup(t)
  const goal='制作一个模组，有模型、动画、图标和粒子，投掷后捕捉生物'
  const r=await harness(scripted([[['item_create',{id:'arcana:orb',name:'Orb'}]]])).start({mode:'react',goal})
  assert.equal(r.status,'partial')
  assert.equal(r.reason,'verification_failed')
  assert.equal(r.metrics.retries,1)
  const gaps=policy.domain.completionGaps
  assert.equal(r.evidence,'unmet')
  assert.deepEqual(r.missingChecks,gaps(goal,[]).map(x=>x.tool))
  assert.deepEqual(gaps(goal,[]).map(x=>x.tool),['script_create','artwork_import','artwork_animate','item_edit','content_create','project_validate'])
  assert.deepEqual(gaps('如何实现捕捉生物？',[]),[])
  const done=(name,value)=>({call:{name,input:{}},result:{ok:true,value:{verified:true,...value}}})
  const event='制作一个捕捉生物的模组'
  const script=done('script_create',{saved:true,staticStructure:{files:[{subscriptions:[{event:'world.afterEvents.itemUse'}]}]}})
  const check=done('project_validate',{scope:'disk'})
  assert.deepEqual(gaps(event,[check,script]).map(x=>x.tool),['project_validate'])
  assert.deepEqual(gaps(event,[script,check]),[])
  const animation=done('artwork_import',{bind:'arcana:orb',links:{animation:'clip'},
    playback:{layers:['idle'],aliases:{idle:'animation.orb.idle'}}})
  assert.deepEqual(gaps(event+'，包含投掷的动画和空中的动画',[animation,script,check]).map(x=>x.tool),['artwork_animate'])
  assert.deepEqual(gaps(event,[done('script_create',{saved:true}),check]).map(x=>x.tool),['script_check'])
})
test('large windows retain bounded history, latest complete exchange and exact journal',()=>{
  const {pack}=mod('agent/core/context')
  const host={digest:v=>createHash('sha256').update(v).digest('hex')}
  const turns=Array.from({length:210},(_,i)=>({text:'',outcomes:[{operation:'op'+i,
    call:{name:'lookup',id:'call'+i,input:{q:i}},result:{ok:true,value:{data:'x'.repeat(1050)}}}]}))
  const p=pack(host,[],{goal:'review',turns},[],{contextTokens:1000000})
  const kept=p.request.history.at(-1).turns
  assert.ok(p.dropped>120)
  assert.ok(p.tokens<14000)
  assert.deepEqual(kept.at(-1),turns.at(-1))
  assert.equal(turns[0].outcomes[0].result.value.data.length,1050)
})
test('artwork routing offers editable MCP stages, with import only after local checks',()=>{
  const {bedrockDomain:d}=mod('platforms/bedrock/agent/domain')
  const {editorFocus}=mod('platforms/bedrock/agent/editor/focus')
  const name=op=>'mcp_modellattice_'+op+'_abc123'
  const goal='给主体建模、绘制贴图并制作待机动画'
  const offered=['art_help','art_schema','art_write','art_read','art_model']
  const search=q=>offered.includes(q)?['mcp_other_'+q+'_dead',name(q)]:[]
  const route=(step,value={},ok=true)=>d.routes(step?[{
    call:{name:step.startsWith('artwork_')?step:name(step==='art_model'?step:'art_write'),
      input:{argumentsJson:JSON.stringify({tool:step,args:{}})}},
    result:{ok,value:step.startsWith('artwork_')?value:{structuredContent:value}}}]:[],goal,search)
  const initial=route()
  assert.deepEqual(initial.slice(0,5),['artwork_workspace',...offered.slice(0,4).map(name)])
  assert(!initial.includes(name('art_model')))
  assert(!initial.includes('artwork_import'))
  assert(!editorFocus()(goal,[])(name('art_model')))
  assert(editorFocus()('use art_model',[])(name('art_model')))
  const guide=d.guidance(offered.map(op=>({name:name(op)})))
  for(const op of ['art_schema','model_build','uv_pack','pixel_edit','animation_edit','animation_preview','pixel_check','visual_board','model_check','export_write'])assert(guide.includes(op),op)
  assert(!guide.includes('art_model'))
  for(const op of ['asset_create','model_build','material_edit','pixel_edit','animation_edit']){
    const next=route(op)
    assert.equal(next[0],name('art_read'))
    assert(next.includes(name('art_write')))
    assert(!next.includes('artwork_import'))
  }
  assert(!route('export_write',{},false).includes('artwork_import'))
  assert(!route('art_model',{published:false}).includes('artwork_import'))
  assert.equal(route('export_write',{destination:'local'})[0],'artwork_inspect')
  assert.equal(route('artwork_inspect',{asset:'bird'})[0],'artwork_validate')
  assert(!route('artwork_validate',{verified:false}).includes('artwork_import'))
  assert.equal(route('artwork_validate',{verified:true,changed:true,action:'import'})[0],'artwork_import')
  assert.equal(route('artwork_validate',{verified:true,changed:true,action:'sync'})[0],'artwork_sync')
  assert(!route('export_write',{destination:'delivery:wisp-v7'}).includes('artwork_import'))
  assert.equal(d.routes([],'预览已有动画',search)[0],'artwork_animation_preview')
  assert(!d.routes([],'更改 AI 模型',search).includes(name('art_write')))
  assert.equal(route('artwork_validate',{verified:true,changed:false})[0],'project_validate')
  assert(route('artwork_import',{verified:true}).includes('artwork_animation_preview'))
  assert(!d.routes([],goal,q=>q==='art_model'?[name(q)]:[]).includes(name('art_model')))
  const expanded=q=>['model_build','model_preview','material_edit','pixel_edit','visual_board','animation_edit','animation_preview','model_check'].includes(q)?[name(q)]:[]
  const after=op=>d.routes([{call:{name:name(op),input:{}},result:{ok:true,value:{}}}],goal,expanded)
  assert.equal(after('model_build')[0],name('model_preview'))
  assert.equal(after('pixel_edit')[0],name('visual_board'))
  assert.equal(after('animation_edit')[0],name('animation_preview'))
  assert(after('animation_preview').includes(name('animation_edit')))
  assert(!d.routes([],'修复配方',search).includes(name('art_write')))
})

test('default ModelLattice workflow edits, reviews, revises, animates and imports a real compact MCP asset',
  {skip:!process.env.ML_MODEL_ROOT},async t=>{
  const base=path.resolve(process.env.ML_MODEL_ROOT)
  const {Client}=require(path.join(base,'node_modules/@modelcontextprotocol/client/dist/index.cjs'))
  const {StdioClientTransport}=require(path.join(base,'node_modules/@modelcontextprotocol/client/dist/stdio.cjs'))
  const {tools,identity,editor,policy,run,session}=await setup(t)
  const {deliveries}=await run('artwork_workspace',{})
  const space=path.join(session.project.path,'.modlattice','artwork','workspace')
  await fs.mkdir(space,{recursive:true})
  const client=new Client({name:'workflow-test',version:'1'})
  try{
    await client.connect(new StdioClientTransport({command:process.execPath,
      args:[path.join(base,'dist/cli.js'),'--space',space,'mcp','--compact'],stderr:'pipe'}))
    const extra=bindings({id:'workflow',name:'ModelLattice',headers:{},env:{},disabled:[]},'1',
      (await client.listTools()).tools,{},()=>{},async(method,params,signal)=>{
        assert.equal(method,'tools/call')
        return client.callTool(params,undefined,{signal})
      }).map(b=>b.tool)
    const local=op=>extra.find(t=>t.name.includes('_'+op+'_'))
    const call=(op,args)=>{
      const tool=local(op)
      return [tool.name,tool.input.properties.argumentsJson?{argumentsJson:JSON.stringify(args)}:args]
    }
    const id='wisp',target='arcana:wisp',folder='wisp-v7'
    const write=(tool,ifRev,args)=>call('art_write',{tool,args:{id,...ifRev?{ifRev}:{},...args}})
    const read=(tool,rev,args={})=>call('art_read',{tool,args:{id,rev,...args}})
    const goal='为实体建模、绘制贴图，检查后修正，再制作待机动画并导入项目'
    const steps=[
      [['artwork_workspace',{}],['content_create',{kind:'entity',id:target,name:'Wisp',withClient:true}]],
      [call('art_help',{topic:'minecraft'}),call('art_schema',{tools:['asset_create'],format:'compact'})],
      [write('asset_create',0,{minecraft:'mob',palette:{a:'#173854',b:'#398992',c:'#c1efbf'}})],
      [write('model_edit',1,{bones:{root:{pivot:[0,0,0]}},cubes:{body:{bone:'root',origin:[-3,0,-2],size:[6,6,4]}}})],
      [write('model_build',2,{ops:[{op:'plane',name:'fin',bone:'root',origin:[-1,6,0],normal:'north',size:[2,2]}]})],
      [write('uv_pack',3,{mode:'islands'})],
      [read('model_preview',4,{style:'unlit',size:64})],
      [write('material_edit',4,{brushes:[{parts:['body','fin'],layer:'base',paint:{op:'material',material:'organic',ramp:'abc'}}]})],
      [read('visual_board',5,{preset:'minecraft_mob'}),read('pixel_check',5,{minecraft:'mob'})],
      [write('pixel_edit',5,{edits:[{layer:'base',face:'body.north',at:[1,2],rows:['cbbc','abba']}]})],
      [read('visual_board',6,{preset:'minecraft_mob'}),read('pixel_check',6,{minecraft:'mob'})],
      [write('animation_edit',6,{clips:{idle:{loop:true,animation_length:1,bones:{root:{position:{0:[0,0,0],0.5:[0,1,0],1:[0,0,0]}}}}}})],
      [read('animation_preview',7,{clip:'idle',frames:4,size:64}),read('model_check',7),read('pixel_check',7,{minecraft:'mob'})],
      [write('export_write',0,{rev:7,path:path.join(deliveries,folder),target:{source:true}})],
      [['artwork_inspect',{folder}],['artwork_validate',{folder,target}]],
      [['artwork_import',{folder,target}]],
      [['project_validate',{}]]
    ]
    const offers=[]
    const actor=scripted(steps)
    const model={...actor,stream(request,...rest){
      offers.push(request.tools.map(t=>t.name))
      return actor.stream(request,...rest)
    }}
    const authority=editor.authority(identity,{read:true,mcp:extra.map(t=>t.name)},async()=>assert.fail('unexpected review'))
    const h=new Harness({authority,tools:[...tools,...extra],model,domain:policy.domain,hint:policy.hint,
      focus:editor.focus({goal,workspace:true,images:[],files:[]}),limits:{maxOffered:48}})
    const r=await h.start({mode:'react',goal})
    const results=r.turns.flatMap(t=>t.outcomes)
    const report=()=>JSON.stringify([r.reason,results.map(o=>[o.call.name,o.result.error,o.result.hint,o.result.value?.issue])])
    assert.equal(r.status,'succeeded',report())
    assert.equal(results.filter(o=>o.result.ok).length,steps.flat().length,report())
    assert(!offers[0].includes(local('art_model').name))
    for(const key of ['art_schema','art_help','art_read','art_write'])assert(offers[0].includes(local(key).name),key)
    assert.equal(results.find(o=>o.call.name==='artwork_validate').result.value.verified,true)
    assert.equal(results.find(o=>o.call.name==='artwork_import').result.value.resources.length,3)
    assert.equal(results.filter(o=>o.call.name===local('art_read').name&&o.result.value?.mcpMedia).length,4)
  }finally{await client.close()}
})

test('real ModelLattice stdio delivers editable animated artwork to all default project targets',
  {skip:!process.env.ML_MODEL_ROOT},async t=>{
  const base=path.resolve(process.env.ML_MODEL_ROOT)
  const {Client}=require(path.join(base,'node_modules/@modelcontextprotocol/client/dist/index.cjs'))
  const {StdioClientTransport}=require(path.join(base,'node_modules/@modelcontextprotocol/client/dist/stdio.cjs'))
  const {tools,identity,editor,policy,run,session}=await setup(t)
  const {deliveries}=await run('artwork_workspace',{})
  const space=path.join(session.project.path,'.modlattice','artwork','workspace')
  await fs.mkdir(space,{recursive:true})
  const client=new Client({name:'modlattice-regression',version:'1'})
  try{
  await client.connect(new StdioClientTransport({command:process.execPath,
    args:[path.join(base,'dist/cli.js'),'--space',space,'mcp','--compact'],stderr:'pipe'}))
  const remote=(await client.listTools()).tools.filter(t=>['art_model','art_icon'].includes(t.name))
  const extra=bindings({id:'test',name:'ModelLattice',headers:{},env:{},disabled:[]},'1',remote,{},()=>{},
    async(method,params,signal)=>{
      assert.equal(method,'tools/call')
      assert.equal(params.arguments.deliveries,deliveries)
      return client.callTool(params,undefined,{signal})
    }).map(b=>b.tool)
  const rig=extra.find(t=>t.name.includes('_art_model_'))
  // Newer servers expose an arbitrary palette map, so the bounded adapter
  // may require the standard JSON envelope even for this optional shortcut.
  assert.ok(rig.input.properties.parts||rig.input.properties.argumentsJson)
  const icon=extra.find(t=>t.name.includes('_art_icon_'))
  const target='arcana:lantern'
  const goal='制作一个模组，右键触发粒子，包含3D模型、动画、图标和脚本'
  const model=scripted([
    [['content_create',{kind:'entity',id:target,name:'Lantern',withClient:true}],
      ['item_create',{id:'arcana:wand',name:'Wand'}],['content_create',{kind:'particle',id:'arcana:glow'}]],
    [[rig.name,{id:'beacon',deliveries,parts:[
      {name:'body',origin:[-2,0,-2],size:[4,4,4],color:'#ff9900'},
      {name:'cap',origin:[-3,4,-3],size:[6,1,6],color:'#005566'}],
      clips:[{name:'idle',bone:'root',seconds:2,channel:'position',peak:[0,1,0]}]}],
      [icon.name,{id:'wand',deliveries,colors:['#ffaa00'],rows:['.a.','aaa','.a.']}]],
    [['artwork_import',{folder:'beacon-v1',target}],['artwork_import',{folder:'wand-v1',target:'arcana:wand'}]],
    [['script_create',{id:'cast',name:'Light effect',scope:'common',entrypoints:[],source:'import {world} from "@modlattice/core";\nworld.afterEvents.itemUse.subscribe(e=>{const p=e.source;p.dimension.spawnParticle("arcana:glow",p.location);});'}]],
    [['project_validate',{}]]
  ])
  const authority=editor.authority(identity,{read:true,mcp:extra.map(t=>t.name)},async()=>assert.fail('unexpected review'))
  const h=new Harness({authority,tools:[...tools,...extra],model,domain:policy.domain,hint:policy.hint})
  const r=await h.start({mode:'react',goal})
  const results=r.turns.flatMap(t=>t.outcomes)
  const report=()=>JSON.stringify([r.reason,policy.domain.completionGaps(goal,results),
    results.map(o=>[o.call.name,o.result.error,o.result.hint,o.result.value?.issues,o.result.value?.verified])])
  assert.equal(r.status,'succeeded',report())
  assert.equal(results.filter(o=>o.result.ok).length,9,report())
  assert.equal(results.find(o=>o.call.name==='script_create').result.value.displayName,'Light effect')
  const art=results.find(o=>o.call.name==='artwork_import').result.value
  assert.equal(art.resources.length,3)
  const resource=art.resources.find(p=>p.slot==='model').resourceId
  assert.match(JSON.stringify(await run('model_inspect',{resource})),/geometry.beacon/)
  assert.equal(results.at(-1).result.value.files.length,4)
  }finally{await client.close()}
})
test('late guard rejection stays pre-commit and locked writes remain blocked',async t=>{
  const {args,app,session,docs,parts,tools,harness}=await rigFixture(t)
  const index=await app.agentIndex(session.id)
  const texture=index.platforms.find(p=>p.id===args.texture)
  const locked={handle:randomUUID(),path:texture.path,active:false,locked:true,revision:0,dirty:false,text:'',disk:parts.texture.hash}
  const original=tools.find(t=>t.name==='artwork_animate')
  const execute=original.run
  original.run=async(...input)=>{
    docs.set(texture.path,{...locked,dirty:true})
    return execute(...input)
  }
  const r=await harness().start({goal:'Check',mode:'direct',tool:'artwork_animate',input:args})
  assert.equal(r.reason,'not_ready')
  assert.equal(r.turns[0].outcomes[0].result.preflight,true)
  assert.equal(r.changes,undefined)
  docs.set(texture.path,locked)
  const dir=path.join((await artworkPaths(session.project.path)).deliveries,'spark-v1')
  const png=PNG.sync.read(await fs.readFile(path.join(dir,'spark.png')))
  png.data[0]=0
  const data=PNG.sync.write(png)
  await fs.writeFile(path.join(dir,'spark.png'),data)
  const existing=JSON.parse(await fs.readFile(path.join(dir,'delivery.json'),'utf8'))
  const file=existing.files.find(f=>f.path==='spark.png')
  file.sha256=createHash('sha256').update(data).digest('hex')
  file.bytes=data.length
  await fs.writeFile(path.join(dir,'delivery.json'),JSON.stringify(existing))
  const sync=await harness().start({goal:'Check',mode:'direct',tool:'artwork_sync',input:{folder:'spark-v1'}})
  assert.match(sync.turns[0].outcomes[0].result.hint,/document_locked/)
})
async function rigFixture(t){
  const ctx=await setup(t)
  const {session,run}=ctx
  const {dir,manifest}=await delivery(session.project.path)
  const geometry={description:{identifier:'geometry.spark',texture_width:16,texture_height:16},
    bones:[{name:'root',pivot:[0,0,0],cubes:[{origin:[-1,0,-1],size:[2,2,2],uv:[0,0]}]}]}
  const clip={animation_length:1,loop:true,bones:{root:{position:{0:[0,0,0],0.5:[0,1,0],1:[0,0,0]}}}}
  for(const [file,doc] of [['spark.geo.json',{format_version:'1.12.0','minecraft:geometry':[geometry]}],
    ['spark.animation.json',{format_version:'1.8.0',animations:{'animation.spark.idle':clip}}]]){
    const data=Buffer.from(JSON.stringify(doc))
    await fs.writeFile(path.join(dir,file),data)
    manifest.files.push({path:file,bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')})
  }
  await fs.writeFile(path.join(dir,'delivery.json'),JSON.stringify(manifest))
  const target='arcana:lantern'
  await run('content_create',{kind:'entity',id:target,name:'Lantern',withClient:true})
  const art=await run('artwork_import',{folder:'spark-v1',scope:'common'})
  const parts=Object.fromEntries(art.resources.map(r=>[r.slot,r]))
  const args={target,...Object.fromEntries(art.resources.map(r=>[r.slot,r.resourceId]))}
  return {...ctx,args,parts}
}
test('MCP reports portable numeric bounds before writing any item',async t=>{
  const {harness}=await setup(t)
  const input={id:'arcana:invalid',preset:'food',changes:[
    {component:'minecraft:use_modifiers',field:'use_duration',valueJson:'3600'}
  ]}
  const report=await harness().start({goal:'Check food',mode:'direct',tool:'item_create_preview',input})
  assert.match(report.turns[0].outcomes[0].result.hint,/use_duration.*0\.05, 60/)
})

test('MCP throwable preview commits an editable, cross-platform interaction',async t=>{
  const {run,parts,harness}=await rigFixture(t)
  const guide=await run('script_platform',{detail:'interactions'})
  assert.equal(guide.steps[0].arguments.preset,'usable')
  const useItem='arcana:orb',flightEntity='arcana:orb_model'
  await run('item_create',{id:useItem,preset:'usable'})
  await run('content_create',{kind:'entity',id:flightEntity,entityPreset:'effect',effect:{ticks:40}})
  const input={id:'main',preset:'throwable',useItem,flightEntity,traceUse:true}
  const before=await run('project_validate',{})
  assert.equal(before.status.bedrock,'passed')
  assert.match(JSON.stringify(before.issues),/model \+ texture/)
  const missing=await harness().start({goal:'Check a throw',mode:'direct',tool:'script_preview',input})
  assert.match(missing.turns[0].outcomes[0].result.hint,/model and texture/)
  await run('artwork_bind',{target:flightEntity,model:parts.model.resourceId,texture:parts.texture.resourceId})
  const preview=await run('script_preview',input)
  assert.equal(preview.ready,true,JSON.stringify(preview.diagnostics))
  assert.equal(preview.interaction.item,useItem)
  // setup.run uses a new task identity each time. Preview tokens stay private to one task.
  assert.equal((await run('script_create',input)).saved,true)
  const result=await run('project_validate',{})
  assert.equal(result.verified,true,JSON.stringify(result))
  assert.equal(result.playtested,false)
})

test('MCP animation preview renders a four-frame strip without changing the project',async t=>{
  const {run,args}=await rigFixture(t)
  const preview=await run('artwork_animation_preview',{...args,framesMs:[0,125,250,375]})
  assert.equal(preview.verified,true)
  assert.equal(preview.previewStatus,'available')
  assert.equal(preview.width,768)
  assert.equal(preview.height,192)
  assert.match(preview.imageRef,/^sha256:/)
})

test('same session inspects newly imported models by UUID and library path',async t=>{
  const {run,parts}=await rigFixture(t)
  for(const resource of [parts.model.resourceId,parts.model.path])
    assert.match(JSON.stringify(await run('model_inspect',{resource})),/geometry.spark/)
})
test('animation preview and approved commit resolve the same imported project resources',async t=>{
  const {run,args,app,session,parts,docs,harness}=await rigFixture(t)
  const index=await app.agentIndex(session.id)
  const texture=index.platforms.find(p=>p.id===args.texture)
  const doc={handle:randomUUID(),path:texture.path,active:false,locked:true,revision:0,dirty:false,text:'',disk:parts.texture.hash}
  for(const [state,error] of [[{dirty:true},'unsaved_changes'],[{saving:true},'save_in_progress'],
    [{external:true},'target_changed'],[{disk:'0'.repeat(64)},'target_changed']]){
    docs.set(doc.path,{...doc,...state})
    const r=await harness().start({goal:'Check',mode:'direct',tool:'artwork_animate',input:args})
    assert.match(r.turns[0].outcomes[0].result.hint,new RegExp(error))
  }
  docs.set(doc.path,doc)
  assert.equal((await run('artwork_animation_preview',args)).verified,true)
  assert.equal((await run('artwork_animate',args)).verified,true)
  const target=index.platforms.find(p=>p.key===args.target&&p.kind==='entity').id
  const again=await run('artwork_animate',{...args,target,model:parts.model.path})
  assert.equal(again.changed,false)
  assert.equal(again.saved,undefined)
  assert.equal((await run('project_validate',{})).verified,true)
})
test('batch normalization fixes only unambiguous aliases and preserves unrelated siblings',async t=>{
  const {harness,tools,policy}=await setup(t)
  const c=new Catalog(tools,policy.domain)
  assert.deepEqual(c.normalize('script_create',{id:'main',name:'main',entrypoints:[],scope:'common',source:'abc'}),
    {id:'main',platform:'common',source:'abc'})
  const conflicting={id:'arcana:one',identifier:'arcana:two'}
  assert.deepEqual(c.normalize('item_create',conflicting),conflicting)
  assert.deepEqual(c.normalize('item_create',{identifier:'arcana:one',displayName:'One',maxStackSize:1,texture:'one'}),
    {id:'arcana:one',name:'One',icon:'one',changes:[{component:'minecraft:max_stack_size',valueJson:'1'}]})
  assert.deepEqual(c.normalize('item_create',{changes:'[{"component":"max_stack_size","field":"value","valueJson":16}]'}),
    {changes:[{component:'minecraft:max_stack_size',valueJson:'16'}]})
  assert.deepEqual(c.normalize('script_api',{queries:[{query:'Entity.isValid'}]}),{queries:['Entity.isValid']})
  assert.equal(c.normalize('item_create',{maxStackSize:99}).maxStackSize,99)
  assert.deepEqual(c.normalize('project_read',{paths:'["/items/a.json","/items/b.json"]'}).paths,['/items/a.json','/items/b.json'])
  assert.equal(c.normalize('item_create',{virtualFolder:'/Items/Spells/'}).virtualFolder,'Items/Spells')
  for(const virtualFolder of ['//share/a','/../a','D:/a','/a/../b'])
    assert.equal(c.normalize('item_create',{virtualFolder}).virtualFolder,virtualFolder)
  const attempt={name:'script_create',input:{id:'main'}}
  const fix={name:'script_create',input:{previewId:'good'}}
  const receipt={saved:true,verified:true,scriptId:'other',language:'js',draftParents:['good']}
  assert.equal(policy.domain.sameTarget(attempt,'verification_failed',fix,undefined,receipt),false)
  assert.equal(policy.domain.sameTarget(attempt,'verification_failed',fix,undefined,{...receipt,scriptId:'main',draftParents:[]}),false)
  const batch=[['item_create',{bad:1}],['item_create',{bad:2}],['item_create',{identifier:'arcana:light',name:'光'}]]
  const report=await harness(scripted([batch])).start({mode:'react',goal:'Create item'})
  const outcomes=report.turns[0].outcomes
  assert.equal(outcomes[0].result.preflight,true)
  assert.match(outcomes[1].result.hint,/Same schema error/)
  assert.equal(outcomes[2].result.value.identifier,'arcana:light')
  assert.equal(report.metrics.executions,1)
})
test('three identical successful lookups surface the resolved tool and discovery returns after use',async t=>{
  const {harness}=await setup(t)
  const offers=[]
  const model={kind:'mock',id:'lookup-test',async *stream(request){
    const i=offers.length
    offers.push(request.tools.map(tool=>tool.name))
    if(i<3)yield {type:'call',call:{id:'lookup'+i,name:'find_tools',input:{query:'workspace_status'}}}
    else if(i===3)yield {type:'call',call:{id:'resolved',name:'workspace_status',input:{}}}
    else yield {type:'text',text:'Done.'}
    yield {type:'end'}
  }}
  const report=await harness(model).start({mode:'react',goal:'Check workspace.'})
  assert.equal(report.status,'succeeded')
  assert.ok(offers[3].includes('workspace_status'))
  assert.ok(!offers[3].includes('find_tools'))
  assert.ok(offers[4].includes('find_tools'))
})
test('a failed creation keeps a scoped candidate, rechecks replacements, and only writes verified source',async t=>{
  const {harness}=await setup(t)
  let turn=0
  const model={kind:'mock',id:'draft-test',async *stream(request){
    if(turn===0)yield {type:'call',call:{id:'initial',name:'script_create',input:{id:'main',source:'import {world} from "@minecraft/server";\nworld.sendMessage(missingName);'}}}
    if(turn===1){
      const failed=request.history.at(-1).turns.at(-1).outcomes[0].result
      assert.equal(failed.error,'verification_failed')
      const previewId=failed.hint.match(/previewId="([a-f0-9]{64})"/)?.[1]
      assert.ok(previewId,failed.hint)
      yield {type:'call',call:{id:'patch',name:'script_create',input:{previewId,replacements:[{find:'missingName',replace:'"done"'}]}}}
    }
    if(turn===2)yield {type:'text',text:'Completed.'}
    turn++
    yield {type:'end'}
  }}
  const report=await harness(model).start({mode:'react',goal:'Create shared script.'})
  assert.equal(report.status,'succeeded',report.reason+JSON.stringify(report.turns.map(t=>t.outcomes.map(o=>[o.result.hint,o.result.value?.resource,o.result.value?.saved,o.result.value?.verified,o.result.value?.draftParents]))))
  assert.equal(report.turns[1].outcomes[0].result.value.saved,true)
  assert.equal(report.turns[1].outcomes[0].result.value.verified,true)
})
for(const mode of ['normal','transient','mismatch'])test('virtual icon link save and exact verification '+mode,async t=>{
  let reads=0
  const {session,harness,run,saves}=await setup(t,doc=>{
    if(!doc||mode==='normal')return doc
    if(mode==='transient'&&reads++>0)return doc
    return {...doc,text:doc.text+' '}
  })
  const item=await run('item_create',{id:'arcana:spark',name:'Spark',virtualFolder:'items'})
  if(mode==='normal')assert.equal((await run('item_read',{resource:'arcana:spark'})).id,'arcana:spark')
  await delivery(session.project.path)
  const art=await run('artwork_import',{asset:'spark',revision:'1',scope:'common'})
  if(mode==='normal'){
    const resourceId=art.resources[0].resourceId
    const audit=await run('artwork_validate',{resourceId})
    assert.equal(audit.verified,true)
    assert.equal(audit.hash,art.resources[0].hash)
    assert.equal((await run('artwork_validate',{resourceId:item.resource})).verified,false)
    assert.equal((await run('artwork_validate',{resourceId,folder:'spark-v1'})).verified,false)
    assert.equal((await run('artwork_validate',{folder:'spark-v1'})).verified,true)
  }
  const model=scripted([[['item_edit',{resource:item.resource,icon:art.resources[0].resourceId,save:true}]],
    [['project_validate',{}]]])
  const h=harness(model)
  const r=await h.start({mode:'react',goal:'Save and check the icon'})
  assert.equal(saves(),1)
  if(mode==='normal'){
    const same=await run('item_edit',{resource:item.resource,icon:art.resources[0].resourceId,save:true})
    assert.equal(same.changed,false)
    assert.equal(same.saved,undefined)
    assert.equal(saves(),1)
  }
  const saved=r.turns[0].outcomes[0].result.value
  assert.equal(saved.saved,true)
  assert.equal(r.turns[1].outcomes[0].result.value.verified,true)
  assert.equal(h.audit(r.id).filter(e=>e.kind==='recovered').length,mode==='transient'?1:0)
  if(mode==='mismatch'){
    assert.equal(r.reason,'verification_failed')
    assert.equal(saved.stage,'buffer')
    assert.equal(saved.verified,false)
  }else{
    assert.equal(r.status,'succeeded')
    assert.equal(saved.verified,true)
    assert.notEqual(saved.hash,saved.diskHash)
    if(mode==='normal'){
      const followup=await run('item_edit',{resource:'arcana:spark',name:'Spark II',save:true})
      assert.equal(followup.verified,true)
      assert.equal(saves(),2)
    }
  }
})

test('shared definitions create complete content without authoring pack declarations',async t=>{
  const {app,run,session,tools}=await setup(t)
  const {id,project}=session
  const {openProject}=mod('hosts/node')
  const snapshot=async()=> (await openProject(project.path)).snapshot
  assert.deepEqual(app.vfs(id).list(),[])
  assert.doesNotMatch(JSON.stringify([...(await snapshot()).extensions.values()]),/"(?:BP|RP)\/|manifest\.json/)
  assert.equal(tools.some(t=>t.name==='script_configure'),false)
  await run('content_create',{kind:'particle',id:'arcana:burst',particle:{lifetime:1.25,color:'#aa3344'}})
  await run('content_create',{kind:'entity',id:'arcana:fox',entity:{health:38,movementSpeed:0.4}})
  await run('item_create',{id:'arcana:fruit',name:'Fruit',item:{maxStackSize:12,nutrition:5,saturationModifier:0.4}})
  const cast='import {world} from "@modlattice/core";\nworld.afterEvents.itemUse.subscribe(e=>{const player=e.source;player.dimension.spawnParticle("arcana:burst",player.location);});'
  await run('script_create',{id:'cast',source:cast})
  await run('script_create',{id:'bonus',source:'export const bonus=2;'})
  const data=await snapshot()
  const record=id=>[...data.content.values()].find(r=>r.key==='arcana:'+id)
  assert.equal(record('burst').properties.lifetime,1.25)
  assert.equal(record('burst').properties.color,'#aa3344')
  assert.equal(record('fox').properties.maxHealth,38)
  assert.equal(record('fruit').properties.maxStackSize,12)
  assert.equal(record('fruit').properties.nutrition,5)
  assert.doesNotMatch(JSON.stringify(app.vfs(id).list()),/manifest\.json|languages\.json|item_texture\.json/)
  const java=mod('platforms/bedrock/workspace/portable').portableContent(data,'fabric').families
  assert.equal(java.particles[0].life,25)
  assert.equal(java.particles[0].color,0xaa3344)
  assert.equal(java.entities[0].health,38)
  const batch=await app.prepareItems(id,project.version,['bedrock','fabric'])
  assert.deepEqual(batch.issues,[])
  const {unzipSync}=require('fflate')
  const packs=Object.values(unzipSync(batch.files.find(f=>f.target==='bedrock').bytes)).map(bytes=>unzipSync(bytes))
  const bp=packs.find(p=>p['scripts/cast.js'])
  const entry=JSON.parse(Buffer.from(bp['manifest.json'])).modules.find(m=>m.type==='script').entry
  const imports=Buffer.from(bp[entry]).toString()
  assert.match(imports,/cast\.js/)
  assert.match(imports,/bonus\.js/)
  assert.doesNotMatch(Buffer.from(bp['scripts/cast.js']).toString(),/bonus\.js/)
  const rp=packs.find(p=>p['texts/languages.json'])
  const atlas=JSON.parse(Buffer.from(rp['textures/item_texture.json']))
  const texture=Object.values(atlas.texture_data)[0].textures
  const fabric=unzipSync(batch.files.find(f=>f.target==='fabric').bytes)
  assert.deepEqual(Buffer.from(rp[texture+'.png']),Buffer.from(fabric['assets/arcana/textures/item/fruit.png']))
  assert.ok(Object.keys(rp).some(name=>name.startsWith('entity/')))
  assert.doesNotMatch(JSON.stringify([...(await snapshot()).extensions.values()]),/manifest\.json|languages\.json|item_texture\.json/)
  assert.equal(app.vfs(id).lookup('/'+entry),undefined)
  await batch.verify()
})
