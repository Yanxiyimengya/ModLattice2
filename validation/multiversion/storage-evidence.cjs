// Independently verify the persisted data in each actual game save, not just
// the in-memory response. Only read Overworld region files from the fixture.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const {inflateSync,gunzipSync}=require('node:zlib')
const {root}=require('../../runtime-java/portable/prepare.cjs')
const targets=require('../../electron/application/javaTargets.json')
const assert=require('node:assert/strict')
const machine=process.argv.includes('--machine')
const tutorial=machine?'machines.md':'block-storage.md'
const demoName=machine?'Machine':'Storage'
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex')
function saved(folder){
 const saves=path.join(folder,'saves')
 for(const name of fs.readdirSync(saves)){
   const dir=path.join(saves,name,'region')
   if(!fs.existsSync(dir))continue
   for(const file of fs.readdirSync(dir).filter(f=>f.endsWith('.mca'))){
     const data=fs.readFileSync(path.join(dir,file))
     if(data.length===0)continue
     assert(data.length>=8192,dir+'/'+file+' truncated region')
     for(let i=0;i<4096;i+=4){
       const start=data.readUIntBE(i,3)*4096
       if(!start)continue
       assert(start>=8192&&start+5<=data.length,dir+'/'+file+' invalid chunk offset')
       const chunk=data.subarray(start+5,start+4+data.readUInt32BE(start))
       const codec=data[start+4]
       const body=codec===2?inflateSync(chunk):codec===1?gunzipSync(chunk):chunk
       if(!body.includes('MLData'))continue
       const record=body.includes('mlsugar:berry')&&body.includes(Buffer.from([1,0,4,83,108,111,116,machine?16:17]))&&
        (machine?body.includes('MLMachine')&&body.includes('"energy":20')&&body.includes('minecraft:apple')&&body.includes('"phase":"done"'):body.includes('{"name":"test"}'))
       if(record)return file+'#'+i/4
     }
   }
 }
}
function evidence(key){
 const dir=path.join(root,'loaders',key)
 const sha256=hash(fs.readFileSync(dir+(machine?'/machine.jar':'/storage.jar')))
 const entries=fs.readdirSync(dir).filter(n=>n.startsWith('test-'))
   .sort((a,b)=>Number(fs.existsSync(dir+'/'+b+'/screenshots/menu.png'))-Number(fs.existsSync(dir+'/'+a+'/screenshots/menu.png')))
 for(const entry of entries){
   const folder=path.join(dir,entry)
   if(!fs.existsSync(folder+'/verified.json'))continue
   const result=JSON.parse(fs.readFileSync(folder+'/verified.json'))
   if(result.sha256!==sha256||!result.results.includes(machine?'PASS machine entity':'PASS storage entity')||
      !result.results.some(s=>s.includes(machine?'ml_machine':'ml_storage')))continue
   assert.equal(hash(fs.readFileSync(folder+'/mods/project.jar')),sha256)
   const chunk=saved(folder)
   if(chunk)return {key,sha256,entry,chunk,menu:result.results.includes('PASS menu sync'),checks:result.results.length}
 }
 return {key}
}
const args=process.argv.slice(2).filter(k=>k!=='--machine')
const publish=args[0]==='--publish'
const keys=publish?[]:args
const rows=(keys.length?keys:Object.entries(targets).flatMap(([v,p])=>Object.keys(p.loaders).map(l=>l+'-'+v))).map(evidence)
for(const row of rows)console.log(row.key,row.entry||'-',row.chunk||'-')
const ok=rows.filter(r=>r.chunk)
console.log('Verified',ok.length,'of',rows.length)
if(ok.length!==rows.length)process.exitCode=1
else if(publish)bundle(...args.slice(1).map(p=>path.resolve(p))).catch(err=>{console.error(err);process.exitCode=1})

async function bundle(windows,project,bedrock,example,ui,form){
 const dist=path.join(windows,'resources/app/dist-electron')
 assert.deepEqual(rows.filter(r=>r.menu).map(r=>r.key).sort(),['fabric-1.21.4','forge-1.12.2','forge-1.21.4','neoforge-1.21.4'])
 const {snapshot}=await require(dist+'/hosts/node').openProject(project)
 const build=require(dist+'/composition').itemPublisher()
 const files={[tutorial]:fs.readFileSync('docs/'+tutorial)}
 for(const row of rows){
   const [loader,mc]=row.key.split('-')
   const built=await build(snapshot,loader,mc)
   assert.equal(hash(built.bytes),row.sha256,row.key+' packaged export')
   const folder=path.join(root,'loaders',row.key,row.entry)
   files['java/'+row.key+'.json']=fs.readFileSync(folder+'/verified.json')
   files['java/'+row.key+'.png']=fs.readFileSync(folder+'/screenshots/result.png')
   if(row.menu)files['java/'+row.key+'-menu.png']=fs.readFileSync(folder+'/screenshots/menu.png')
 }
 const checks=[]
 for(const pass of ['initial','reload','form']){
   const log=fs.readFileSync(path.join(pass==='form'?form:bedrock,pass+'.log'),'utf8')
   assert(!/\[error\]|\[MLBOX\] FAILED/i.test(log))
   assert(log.includes('[MLBOX] COMPLETE '+pass))
   checks.push(...Array.from(log.matchAll(/\[MLBOX\] PASS (\w+)/g),m=>m[1]))
   files['bedrock/'+pass+'.txt']=Buffer.from(log.split(/\r?\n/).filter(s=>s.includes('[MLBOX]')).join('\n'))
 }
 assert.deepEqual(checks,machine?['slots','blocked','starved','capacity','ticks','paused','reload','resume','product','detached','deposit','process','withdraw']:
    ['size','instances','slots','detached','replacement','reload','drop','deposit','withdraw'])
 for(const name of machine?['component-picker','machine-inspector','machine-layout']:['component-picker','storage-inspector'])files[name+'.png']=fs.readFileSync(path.join(ui,name+'.png'))
 for(const f of fs.readdirSync(example+'/Storage',{recursive:true,withFileTypes:true}))if(f.isFile()){
   const file=path.join(f.parentPath,f.name),id=path.relative(example,file).replaceAll('\\','/')
   assert(/^Storage\/(?:modlattice\.json|(?:assets|content|extensions|profiles|sources)\/.+)$/.test(id),id)
   const bytes=fs.readFileSync(file)
   assert(!/[A-Z]:[\\/]|\/Users\//i.test(bytes.toString('utf8')),id)
   files[id]=bytes
 }
 // Re-open the tutorial and probe in the shipped app. Keep the test-only
 // scripts out of the user's demo, and separate demo hashes from test hashes.
 const {nativeWorkspace}=require(dist+'/workspace')
 const dirs=[bedrock,form,example].map(dir=>path.join(dir,'Storage'))
 const data=fs.mkdtempSync(path.resolve(__dirname,'../.output/storage-release-'))
 const app=nativeWorkspace(data,new Set(),new Set(dirs),()=>{})
 const demo={}
 try{
   for(const dir of dirs){
     const probe=dir!==dirs[2],{id}=await app.api.openProject(dir)
     const bp=await app.prepareItems(id,'1.26.70',['bedrock'])
     assert.deepEqual(bp.issues,[])
     const bytes=bp.files[0].bytes
     assert.equal(hash(bytes),hash(fs.readFileSync(path.join(dir,'..',probe?'Probe.mcaddon':'Example.mcaddon'))),dir)
     if(probe)continue
     files[demoName+'.mcaddon']=bytes
     demo[demoName+'.mcaddon']=hash(bytes)
     for(const [v,pin] of Object.entries(targets)){
       const jars=await app.prepareItems(id,'1.26.70',Object.keys(pin.loaders),v)
       assert.deepEqual(jars.issues,[])
       for(const f of jars.files){
         const name='mods/'+f.target+'-'+v+'/'+demoName+'.jar'
         files[name]=f.bytes
         demo[name]=hash(f.bytes)
       }
     }
   }
 }finally{await app.dispose()}
 assert.equal(Object.keys(demo).length,rows.length+1)
 const receipt={java:rows.map(({entry,...r})=>r),bedrock:{target:'1.26.70',checks,
   probeSha256:hash(fs.readFileSync(bedrock+'/Probe.mcaddon')),formSha256:hash(fs.readFileSync(form+'/Probe.mcaddon'))},demo}
 const out=path.dirname(windows)
 fs.writeFileSync(out+'/verification.json',files['verification.json']=Buffer.from(JSON.stringify(receipt,null,2)))
 fs.writeFileSync(out+'/'+demoName+'.zip',require('fflate').zipSync(files))
 console.log('Published',rows.length,'Java outputs,',rows.filter(r=>r.menu).length,'menus,',checks.length,'Bedrock checks')
}
