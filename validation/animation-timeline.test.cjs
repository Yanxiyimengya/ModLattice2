// Run after npm run build:electron
const test=require('node:test')
const assert=require('node:assert/strict')
const {compileClip,editClip,sampleClip}=require('../dist-electron/platforms/bedrock/animation')
const {patch}=require('../dist-electron/platforms/bedrock/bedrock')
const id='animation.rig.idle'
const clip=compileClip({
  animation_length:2,loop:true,
  bones:{
    body:{rotation:{'0.00':[0,0,0],'0.625':{pre:[0,'q.life_time',0],post:[0,15,0],extension:17},'1.25':[0,30,0]}},
    foot:{position:{'0.625':[0,1,2],'1.25':[3,4,5]}},
    tip:{scale:1},
  },
  timeline:{'0.125':'v.active = 1;'}
})
const [body,foot,tip]=clip.tracks
const keys=[body.keys[1],foot.keys[0]]
function apply(result) {
  assert.equal(result.error,undefined)
  let source=JSON.stringify({animations:{[id]:clip.raw}})
  for(const change of result.changes)source=patch(source,change.keys,change.value)
  return JSON.parse(source).animations[id]
}
test('multi-track interpolation preserves exact stamps, expressions, constants, extensions and events',()=>{
  const change=editClip(id,clip,{type:'interpolate',keys:[...keys,tip.keys[0]],interpolation:'catmullrom'})
  const raw=apply(change)
  assert.deepEqual(raw.bones.body.rotation['0.625'],{...keys[0].value,lerp_mode:'catmullrom'})
  assert.deepEqual(raw.bones.foot.position['0.625'],{post:[0,1,2],lerp_mode:'catmullrom'})
  assert.deepEqual(raw.bones.tip.scale[0],{post:[1,1,1],lerp_mode:'catmullrom'})
  assert.deepEqual(raw.timeline,clip.raw.timeline)
  assert.ok(Object.hasOwn(raw.bones.body.rotation,'0.00'))
  assert.equal(change.selection.length,3)
  assert.equal(clip.raw.bones.body.rotation['0.625'].lerp_mode,undefined)
  const result=editClip(id,compileClip(raw),{type:'interpolate',keys,interpolation:'linear'})
  assert.ok(result.changes.every(c=>c.keys.at(-1)==='lerp_mode'))
})
test('reverse and align are atomic, allow swaps and reject occupied or repeated destinations',()=>{
  const keys=body.keys.slice(1)
  const result=editClip(id,clip,{type:'retime',keys,times:[1.25,.625]})
  const raw=apply(result)
  assert.deepEqual(raw.bones.body.rotation['1.25'],keys[0].value)
  assert.deepEqual(raw.bones.body.rotation['0.625'],keys[1].value)
  for(const times of [[0,.6],[.6,.6],[-1,.6],[NaN,.6],[1]]) {
    const failed=editClip(id,clip,{type:'retime',keys,times})
    assert.ok(failed.error)
    assert.deepEqual(failed.changes,[])
    assert.deepEqual(failed.selection,[])
  }
  assert.equal(apply(editClip(id,clip,{type:'retime',keys,times:[.65,2.05]})).animation_length,2.05)
})
test('unsupported tracks and older versions reject the whole interpolation edit',()=>{
  const old=compileClip(clip.raw,'1.7.0')
  const broken=compileClip({...clip.raw,bones:{...clip.raw.bones,foot:{position:{'0.625':{post:[1,2,3],lerp_mode:'custom'}}}}})
  for(const target of [old,broken]){
    const result=editClip(id,target,{type:'interpolate',keys,interpolation:'catmullrom'})
    assert.equal(result.error,'unsupported')
    assert.deepEqual(result.changes,[])
  }
})
test('insert samples the channel, paste preserves relative times and rejects conflicts',()=>{
  const channel={bone:'foot',channel:'position'}
  const pose=sampleClip(clip,1,{}).pose.foot.position
  const inserted=apply(editClip(id,clip,{type:'add',...channel,time:1}))
  assert.deepEqual(inserted.bones.foot.position[1],pose)
  const group=[keys[0],foot.keys[1]]
  const copy=apply(editClip(id,clip,{type:'paste',keys:group,time:1.5}))
  assert.deepEqual(copy.bones.body.rotation['1.5'],keys[0].value)
  assert.deepEqual(copy.bones.foot.position['2.125'],foot.keys[1].value)
  assert.equal(copy.animation_length,2.125)
  const blocked=editClip(id,clip,{type:'paste',keys:group,time:.625})
  assert.equal(blocked.error,'collision')
  assert.deepEqual(blocked.changes,[])
})
test('timeline edits round-trip through the default workspace save and Bedrock package',async t=>{
  const fs=require('node:fs/promises'),path=require('node:path')
  const {unzipSync}=require('fflate')
  const {nativeWorkspace}=require('../dist-electron/workspace')
  const output=path.join(__dirname,'.output','timeline')
  await fs.mkdir(output,{recursive:true})
  const dir=await fs.mkdtemp(path.join(output,'export-'))
  const workspace=nativeWorkspace(dir,new Set([dir]),new Set(),()=>{})
  t.after(()=>workspace.dispose())
  const {api}=workspace,version='1.26.70'
  const session=await api.createProject(dir,{kind:'ice',name:'Timeline',type:'附加包',namespace:'rig',version,defaultScope:'common'})
  const raw={animation_length:2,bones:{body:{rotation:{'0':[0,0,0],'1':[0,10,0],'2':[0,0,0]}}}}
  const data=Buffer.from(JSON.stringify({format_version:'1.8.0',animations:{[id]:raw}})).toString('base64')
  await api.importAsset(session.id,{name:'rig.animation.json',stem:'rig',options:{kind:'animation',folder:''},
    data,importsHash:(await api.catalog(session.id)).importsHash})
  const file=(await api.catalog(session.id)).objects.find(o=>o.kind==='animation').path
  const original=await api.readDocument(session.id,file)
  const source=compileClip(JSON.parse(original.content).animations[id])
  const edits=editClip(id,source,{type:'interpolate',keys:source.tracks[0].keys,interpolation:'catmullrom'})
  let text=original.content
  for(const change of edits.changes)text=patch(text,change.keys,change.value,file)
  assert.equal((await api.saveDocument(session.id,file,text,original.hash)).status,'saved')
  await api.closeProject(session.id)
  const reopened=await api.openProject(session.project.path)
  const saved=JSON.parse((await api.readDocument(reopened.id,file)).content).animations[id]
  assert.equal(saved.bones.body.rotation[1].lerp_mode,'catmullrom')
  const pkg=await workspace.prepare(reopened.id,version,true)
  function animations(bytes){
    for(const [name,payload] of Object.entries(unzipSync(bytes))){
      if(name.endsWith('.mcpack')){
        const nested=animations(payload)
        if(nested)return nested
      }else if(name.endsWith('.animation.json'))return JSON.parse(Buffer.from(payload)).animations
    }
  }
  assert.deepEqual(animations(pkg.bytes)?.[id],saved)
})
