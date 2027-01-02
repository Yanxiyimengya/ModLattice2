const test=require('node:test')
const assert=require('node:assert/strict')
const path=require('node:path')
const fs=require('node:fs/promises')
const {PNG}=require('pngjs')
const {unzipSync}=require('fflate')
const out=process.env.ML_KERNEL_OUT||path.resolve(__dirname,'../../dist-electron')
const {ProjectVfs}=require(out+'/vfs/filesystem')
const {nativeWorkspace}=require(out+'/workspace')
const {openProject}=require(out+'/hosts/node')
const {patch}=require(out+'/platforms/bedrock/bedrock')
const {library,libraryTools}=require(out+'/platforms/bedrock/agent/editor/library')
const {ProjectFiles}=require(out+'/platforms/bedrock/agent/editor/files')
const {moveTools}=require(out+'/platforms/bedrock/agent/editor/move')
const {listing}=require(out+'/agent/local/explore')
const {authoringMounts}=require(out+'/platforms/bedrock/workspace/mounts')
const version='1.26.70'

test('standalone VFS has stable file identities and confines paths to mounts',()=>{
  const entries=new Map([['one/a.json',{id:'f1',owner:'a',member:'a'}],['two/a.json',{id:'f2',owner:'b',member:'b'}]])
  const mounts=['one/','two/'].map((root,i)=>({id:i?'b':'a',root,prefix:''}))
  assert.throws(()=>new ProjectVfs(entries,mounts))
  assert.throws(()=>new ProjectVfs(new Map([...entries].reverse()),mounts))
  const neutral=new ProjectVfs(new Map([['scripts/example.js',{id:'f3',owner:'c',member:'root'}]]))
  assert.equal(neutral.resolve('/scripts/example.js'),'scripts/example.js')
  for(const bad of ['BP/scripts/example.js','RP/textures/a.png','scripts/example.js','/','/../x','//server/file','/scripts/./e','/scripts//file','/D:/x','/con','/scripts/EXAMPLE.js','/scripts/example.js/sub','/scripts/..\\x'])
    assert.throws(()=>neutral.resolve(bad,true),bad)
})

test('multiple packs keep identical relative names independent; metadata stays private',()=>{
  const mounts=authoringMounts([{id:'w',role:'world',root:''},...['abc','def'].map(id=>({id,role:'resource',root:'resource_packs/'+id+'/'}))])
  const locations=new Map(mounts.map(m=>[m.root+(m.id==='w'?'lattice/project.json':'textures/a.png'),{member:m.id,id:m.id,owner:m.id}]))
  const view=new ProjectVfs(locations,mounts)
  assert.equal(view.byId('w'),undefined)
  for(const member of ['abc','def']){
    const key='/packs/'+member+'/textures/a.png'
    assert.equal(view.byId(member),key)
    assert.equal(view.resolve(key),'resource_packs/'+member+'/textures/a.png')
  }
  assert.throws(()=>view.resolve('/textures/a.png',true))
})

async function fixture(t){
  const root=await fs.mkdtemp(path.join(await fs.realpath(require('node:os').tmpdir()),'ml-vfs-'))
  const data=path.join(root,'profile')
  await fs.mkdir(data)
  const app=nativeWorkspace(data,new Set([root]),new Set(),()=>{})
  t.after(async()=>{await app.dispose();await fs.rm(root,{recursive:true,force:true,maxRetries:4})})
  const {api}=app
  const {id,project}=await api.createProject(root,{version,kind:'ice',name:'Test',namespace:'vfstest',defaultScope:'common',type:'附加包'})
  const find=async p=>(await api.listResources(id)).find(e=>e.path===p)
  async function move(from,destination){
    const c=await api.catalog(id),file=await api.readDocument(id,from)
    const moves=[{path:from,hash:file.hash,destination}]
    const baseline={tree:c.treeHash,imports:c.importsHash,atlas:c.atlasHash,terrain:c.terrainHash??null}
    await api.reviewMove(id,moves,baseline)
    await api.moveAssets(id,moves,baseline)
  }
  return {app,api,id,project,find,move,root}
}

test('only current projects open, raw directories and old manifests are never converted',async t=>{
  const {api,root,project,id}=await fixture(t)
  await api.closeProject(id)
  const raw=path.join(root,'input')
  await fs.mkdir(raw)
  const manifest=path.join(project.path,'modlattice.json')
  const data=JSON.parse(await fs.readFile(manifest,'utf8'))
  assert.equal(data.formatVersion,2)
  const old=JSON.stringify({...data,formatVersion:1})
  await fs.writeFile(manifest,old)
  const before=await fs.readdir(root)
  const app=nativeWorkspace(path.join(root,'profile'),new Set([root]),new Set([raw,project.path]),()=>{})
  t.after(()=>app.dispose())
  await assert.rejects(app.api.openProject(raw))
  await assert.rejects(app.api.openProject(project.path))
  assert.equal(await fs.readFile(manifest,'utf8'),old)
  assert.deepEqual(await fs.readdir(root),before)
})

test('rooted imports survive moves, reopen, history and both compilers',async t=>{
  const {api,id,project,app,find,move}=await fixture(t)
  const script=(name,source)=>api.createContent(id,{kind:'script',language:'js',name,id:name,creationScope:'common',source:'// @modlattice common\n'+source})
  const helper=await script('helper','export function label(){return "ok"}')
  await script('main','import {label} from "/scripts/helper.js"\nimport {world} from "@minecraft/server"\nworld.afterEvents.playerSpawn.subscribe(e=>e.player.sendMessage(label()))')
  const file=await find('/scripts/helper.js')
  assert.equal('alias' in file,false)
  const index=library(await app.agentIndex(id))
  assert.equal(index.name(helper),file.path)
  assert.equal(index.resolve(file.path),helper)
  assert.equal(index.resolve(file.resourceId),helper)
  assert.deepEqual(listing([file.path],'rev',{directory:'/scripts'},()=>true).paths,[file.path])
  assert.ok((await api.references(id,{paths:[file.path]})).users.some(u=>u.path==='/scripts/main.js'))
  const session={session:app.view(),service:app,files:{open:async()=>({documents:[]})}}
  const preview=libraryTools(moveTools(session),app,id).find(t=>t.name==='resource_move_preview')
  const ctx={identity:{actor:'editor'},assertCurrent(){}}
  const changes=await preview.run({moves:[{path:file.path,destination:'/scripts/lib/utils.js'}]},ctx)
  assert.equal(changes.moves[0].path,file.path)
  assert.equal(changes.moves[0].destination,'/scripts/lib/utils.js')
  await assert.rejects(preview.run({moves:[{path:file.path,destination:'/scripts/../escape.js'}]},ctx))
  await move(file.path,'/scripts/lib/utils.js')
  assert.equal((await find('/scripts/lib/utils.js')).resourceId,file.resourceId)
  assert.match((await api.readDocument(id,'/scripts/main.js')).content,/from "\/scripts\/lib\/utils.js"/)
  await api.projectHistory(id,'undo')
  assert.equal((await find(file.path)).fileId,file.fileId)
  await api.projectHistory(id,'redo')
  const built=await app.prepareItems(id,version,['bedrock','fabric'])
  assert.deepEqual(built.issues,[])
  const jar=unzipSync(built.files.find(row=>row.name.endsWith('.jar')).bytes)
  const program=JSON.parse(Buffer.from(jar['modlattice/items-v1.json'])).scripts
  assert.deepEqual(program.map(s=>s.path),['/scripts/lib/utils.js','/scripts/main.js'])
  const read=bytes=>Object.entries(unzipSync(bytes)).flatMap(([name,data])=>/\.mcpack$/.test(name)?read(data):name.endsWith('scripts/main.js')?[Buffer.from(data).toString()]:[])
  assert.match(read(built.files.find(row=>!row.name.endsWith('.jar')).bytes).join(''),/from ".\/lib\/utils.js"/)
  const hashes=async()=>[...(await openProject(project.path)).snapshot.hashes].sort()
  const before=await hashes()
  await api.closeProject(id)
  const reopened=await api.openProject(project.path)
  assert.equal((await api.listResources(reopened.id)).find(e=>e.path==='/scripts/lib/utils.js').fileId,file.fileId)
  assert.deepEqual(await hashes(),before)
})

test('save as routes new scripts and binary structure copies to their owning mounts',async t=>{
  const {api,id,find}=await fixture(t)
  const file='/scripts/lib/copied.js'
  const content='// @modlattice common\nexport const value=1\n'
  assert.equal((await api.saveDocument(id,file,content,null)).status,'saved')
  assert.equal((await api.readDocument(id,file)).content,content)
  assert.equal((await api.saveDocument(id,file,content,null)).status,'changed')
  const spec={kind:'structure',id:'vfstest:start',name:'',language:'js'}
  await api.createContent(id,spec)
  const source=await find('/structures/vfstest/start.mcstructure')
  const {hash}=await api.readDocument(id,source.path)
  const destination='/structures/vfstest/copy.mcstructure'
  await api.createContent(id,{...spec,id:'vfstest:copy',structureFrom:{path:source.path,hash,destination}})
  assert.notEqual((await find(destination)).fileId,source.fileId)
  assert.equal((await api.readDocument(id,destination)).hash,hash)
})

test('absolute texture references are committed with their atlas and participate in undo',async t=>{
  const {api,id,find}=await fixture(t)
  const item=await api.createContent(id,{kind:'item',id:'vfstest:berry',name:'Berry',itemPreset:'food',language:'js',creationScope:'common'})
  const png=new PNG({width:16,height:16});png.data.fill(255)
  const alias=await api.importAsset(id,{name:'ruby.png',stem:'ruby',options:{kind:'texture',folder:'items'},
    data:PNG.sync.write(png).toString('base64'),importsHash:(await api.catalog(id)).importsHash})
  const file=await find('/textures/items/ruby.png')
  const address='/items/vfstest_berry.json'
  const original=await api.readDocument(id,address)
  const text=patch(original.content,['minecraft:item','components','minecraft:icon'],file.path,item)
  await assert.rejects(api.saveDocument(id,address,text.replace(file.path,'/textures/missing.png'),original.hash))
  assert.equal((await api.readDocument(id,item)).hash,original.hash)
  const saved=await api.saveDocument(id,address,text,original.hash)
  assert.equal(saved.status,'saved')
  const key=JSON.parse((await api.readDocument(id,item)).content)['minecraft:item'].components['minecraft:icon']
  assert.equal((await api.catalog(id)).icons[key],alias)
  assert.equal(JSON.parse((await api.readDocument(id,address)).content)['minecraft:item'].components['minecraft:icon'],file.path)
  assert.equal((await api.saveDocument(id,address,text,original.hash)).status,'changed')
  await api.projectHistory(id,'undo')
  assert.equal((await api.readDocument(id,address)).hash,original.hash)
})

test('block material paths resolve through the same identity after a texture move',async t=>{
  const {api,id,app,find,move}=await fixture(t)
  const alias=await api.createContent(id,{kind:'block',id:'vfstest:ruby',name:'Ruby',language:'js',creationScope:'common'})
  const block='/blocks/vfstest_ruby.json'
  const png=new PNG({width:16,height:16});png.data.fill(255)
  await api.importAsset(id,{name:'ruby.png',stem:'ruby',options:{kind:'texture',folder:'blocks'},
    data:PNG.sync.write(png).toString('base64'),importsHash:(await api.catalog(id)).importsHash})
  const texture=await find('/textures/blocks/ruby.png')
  const doc=await api.readDocument(id,block)
  const value=JSON.parse(doc.content)
  value['minecraft:block'].components={
    'minecraft:geometry':'minecraft:geometry.full_block',
    'minecraft:material_instances':{'*':{texture:texture.path,render_method:'opaque'}}
  }
  const material=async()=>JSON.parse((await api.readDocument(id,block)).content)['minecraft:block'].components['minecraft:material_instances']['*'].texture
  assert.equal((await api.saveDocument(id,block,JSON.stringify(value),doc.hash)).status,'saved')
  assert.equal(await material(),texture.path)
  const dest='/textures/blocks/ores/gem.png'
  await move(texture.path,dest)
  assert.equal((await find(dest)).resourceId,texture.resourceId)
  assert.equal(await material(),dest)
  // The Agent sees the same virtual text for closed sources and live drafts.
  const identity={actor:'editor',session:'vfs',project:id}
  const ctx={identity,task:'read',assertCurrent(){}}
  const catalog=await app.agentIndex(id)
  let live
  const reader=new ProjectFiles(api,app.view(),identity,async()=>live,()=>{},
    async()=>({documents:live?[live]:[]}),()=>app.agentIndex(id))
  const tools=libraryTools(reader.tools([],catalog),app,id)
  const run=name=>tools.find(t=>t.name===name).run({path:block},ctx)
  const closed=await run('project_read')
  assert.equal(closed.path,block)
  assert.ok(closed.text.includes(dest))
  assert.equal((await run('document_inspect')).hash,closed.hash)
  assert.equal((await reader.source(alias,ctx,false,catalog)).text,closed.text)
  const saved=await api.readDocument(id,block)
  live={path:alias,handle:'h',revision:1,disk:saved.hash,text:saved.content,dirty:false,locked:false}
  assert.equal((await run('project_read')).hash,closed.hash)
  assert.equal(await app.agentDocument(id,alias,saved.content),saved.hash)
  assert.deepEqual((await app.prepareItems(id,version,['bedrock','forge'])).issues,[])
})

test('plugin preview pins VFS identity and refuses a stale acceptance',async t=>{
  const {api,id,app,root}=await fixture(t)
  const alias=await api.createContent(id,{kind:'item',id:'vfstest:test',name:'Test',itemPreset:'plain',language:'js',creationScope:'common'})
  const file=(await api.listResources(id)).find(f=>f.path==='/items/vfstest_test.json')
  const disk=await api.readDocument(id,file.path)
  // Node has no Electron utilityProcess. Emulate just its message port, using
  // the production manager, library resolver, QuickJS runner and ticket checks.
  const {EventEmitter}=require('node:events')
  const electron=require.resolve('electron'),prior=require.cache[electron],port=process.parentPort
  t.after(()=>{
    if(prior)require.cache[electron]=prior
    else delete require.cache[electron]
    if(port)process.parentPort=port
    else delete process.parentPort
  })
  require.cache[electron]={exports:{utilityProcess:{fork(entry){
    const child=new EventEmitter(),parent=new EventEmitter()
    child.kill=()=>child.emit('exit')
    child.postMessage=data=>parent.emit('message',{data})
    parent.postMessage=data=>child.emit('message',data)
    process.parentPort=parent
    delete require.cache[entry]
    require(entry)
    return child
  }}}}
  const {desktopPlugins}=require(out+'/composition/extensions')
  const plugins=desktopPlugins(root,app,async()=>{})
  t.after(()=>plugins.reset())
  const request={type:'run',command:'ext:demo.stack/limit',path:file.path,revision:1,hash:disk.hash,text:disk.content}
  await assert.rejects(plugins.pluginAction(id,{...request,path:alias}))
  const preview=await plugins.pluginAction(id,request)
  assert.equal(preview.after,16)
  const text=await plugins.pluginAction(id,{type:'accept',ticket:preview.ticket})
  assert.equal(JSON.parse(text)['minecraft:item'].components['minecraft:max_stack_size'],16)
  const stale=await plugins.pluginAction(id,request)
  await api.saveDocument(id,file.path,text,disk.hash)
  await assert.rejects(plugins.pluginAction(id,{type:'accept',ticket:stale.ticket}))
})
