// Run with node validation/particle-mcp.cjs after npm run build.
// Real global MCP gateway -> isolated project -> headless Electron -> WebGL.
const assert=require('node:assert/strict')
const {spawn}=require('node:child_process')
const fs=require('node:fs'),path=require('node:path')
const {createInterface}=require('node:readline')
const {PNG}=require('pngjs')
const output=path.join(__dirname,'.output','particle-mcp')
fs.mkdirSync(output,{recursive:true})
const root=fs.mkdtempSync(path.join(output,'run-'))
const client=spawn(process.execPath,['dist-electron/protocols/mcp.js','--headless','--data-dir',path.join(root,'profile')],
  {windowsHide:true,stdio:['pipe','pipe','inherit']})
const lines=createInterface({input:client.stdout})[Symbol.asyncIterator]()
let id=0
async function request(method,params){
  client.stdin.write(JSON.stringify({jsonrpc:'2.0',id:++id,method,params})+'\n')
  const msg=JSON.parse((await lines.next()).value)
  assert.equal(msg.id,id)
  assert(!msg.error,JSON.stringify(msg.error))
  return msg.result
}
async function tool(name,args={},fail=false){
  const result=await request('tools/call',{name,arguments:args})
  const label=args.name??name
  if(fail){
    assert(result.isError,label+' should fail')
    return result.content[0].text
  }
  assert(!result.isError,label+' '+result.content[0].text.slice(0,500))
  return result
}
const call=(name,args,fail)=>tool('project_call',{name,arguments:args},fail)
async function board(name,args,file){
  const {content,structuredContent:r}=await call(name,args)
  assert.equal(r.previewStatus,'available')
  const image=content.find(item=>item.type==='image')
  assert(image&&image.mimeType==='image/png')
  assert(!JSON.stringify(r).includes('base64'))
  const png=Buffer.from(image.data,'base64')
  assert.equal(PNG.sync.read(png).width,r.previewWidth)
  if(file)fs.writeFileSync(path.join(output,file+'.png'),png)
  console.log(name,r.versions.map(v=>[v.peakParticles,v.width,v.height,v.depth]),r.frames.map(f=>f.time))
  return r
}
async function main(){
  await request('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'test',version:'1'}})
  client.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n')
  await tool('project_create',{path:path.join(root,'Fountain'),namespace:'lab',headless:true})
  await tool('studio_sync')
  const names=['particle_preview','particle_compare','particle_tune']
  const catalog=(await tool('project_tools',{names})).structuredContent
  assert.deepEqual(catalog.missing,[])
  const created=(await call('content_create',{kind:'particle',id:'lab:fountain'})).structuredContent.value
  assert(created.verified&&created.resourceId,JSON.stringify(created).slice(0,500))
  const opts={path:created.resourceId,seed:42,duration:3}
  const initial=await board('particle_preview',opts,'initial')
  assert.equal(initial.frames.length,3)
  assert.equal(initial.textures[0].status,'available')
  assert.equal(initial.frames[0].cells.length,3)
  assert.equal((await board('particle_preview',opts)).imageRef,initial.imageRef)
  assert.match(await call('particle_preview',{...opts,times:[2,1]},true),/time|bad_args/i)
  assert.match(await call('particle_compare',{...opts,particleEdit:'{"identifier":"bad"}'},true),/bad_args/i)
  const tuned=await board('particle_tune',{...opts,target:{width:2,height:2,depth:2,peakParticles:60},iterations:6,at:1.5},'tuned')
  console.log(JSON.stringify(tuned.tuning))
  assert(tuned.tuning.improved)
  assert.equal(tuned.tuning.checks.length,2)
  const particleEdit=tuned.tuning.particleEdit,hash=initial.hash
  const compared=await board('particle_compare',{...opts,particleEdit,hash,at:1.5},'compare')
  assert.equal(tuned.imageRef,compared.imageRef)
  assert.equal(compared.frames[1].cells.length,3)
  assert.equal(compared.frames[0].tick,compared.frames[1].tick)
  assert(compared.changedPixels.every(n=>n>0&&n<compared.tilePixels))
  assert(compared.frames[1].cells.every(c=>c.coverage>0&&!c.edgePixels&&!c.limited))
  assert.equal((await board('particle_preview',opts)).hash,hash)
  const apply=await call('document_edit',{path:opts.path,hash,particleEdit})
  assert.equal(apply.structuredContent.value.verified,true)
  const draft=await board('particle_compare',{...opts,savedBaseline:true,at:1.5})
  assert(draft.dirty)
  assert.equal(draft.baselineHash,hash)
  assert.equal(draft.candidateHash,tuned.candidateHash)
  assert.equal(draft.imageRef,tuned.imageRef)
  assert.match(await call('document_edit',{path:opts.path,hash,particleEdit},true),/conflict|changed/i)
  const saved=await call('document_save',{path:opts.path,hash:draft.hash})
  assert.equal(saved.structuredContent.value.verified,true)
  const latest=await board('particle_preview',{...opts,times:[.4,1.5,2.6]},'saved')
  assert(!latest.dirty)
  assert.equal(latest.hash,tuned.candidateHash)
  const visual=await board('particle_tune',{...opts,target:{coverage:.08},at:1.5,iterations:5},'coverage')
  const attempts=visual.tuning.attempts
  assert(visual.tuning.improved&&attempts.length>1,JSON.stringify(visual.tuning))
  assert(attempts.some(trial=>trial.error<attempts[0].error))
  console.log('WebGL coverage trials',attempts.map(a=>a.coverage))
  const tint=JSON.stringify({material:'particles_add',components:{
    'minecraft:particle_appearance_tinting':{color:[.15,.65,1,.8]},
    'minecraft:particle_motion_dynamic':{linear_acceleration:[0,-4,0]},
    'minecraft:particle_initial_speed':['(variable.particle_random_1 - 0.5) * 3','2.75 + variable.particle_random_2 * 1.5','(variable.particle_random_3 - 0.5) * 3']
  }})
  const blue=await board('particle_preview',{...opts,particleEdit:tint,times:[.45,1.5,2.55]},'fountain')
  assert(blue.frames.every(f=>f.cells.some(c=>c.coverage>0)))
  const same=await board('particle_tune',{...opts,target:{peakParticles:60}})
  assert(!same.tuning.improved&&!same.tuning.particleEdit)
  assert.deepEqual(same.changedPixels,[0,0,0])
  const another=(await call('content_create',{kind:'particle',id:'lab:second'})).structuredContent.value
  const other=await board('particle_compare',{...opts,candidatePath:another.resourceId,at:1.5})
  assert.equal(other.versions[0].peakParticles,60)
  assert.equal(other.versions[1].peakParticles,8)
  const project=await tool('project_validate')
  assert(project.structuredContent.verified,JSON.stringify(project.structuredContent).slice(0,500))
  const single=await board('particle_preview',{...opts,view:'isometric',times:[1.4],background:'light'},'iso')
  assert.equal(single.frames[0].cells.length,1)
  console.log('PASS',output)
}
main().catch(error=>{console.error(error);process.exitCode=1}).finally(()=>client.stdin.end())
