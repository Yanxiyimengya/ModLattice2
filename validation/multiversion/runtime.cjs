// Exercise the workbench run pipeline with isolated projects, never launcher saves.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {fixture}=require('./fixture.cjs')
const {instanceName}=require('../../dist-electron/platforms/java/runtime')
const pins=require('../../electron/application/javaTargets.json')
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
async function main(){
 const output=path.resolve(__dirname,'../.output')
 fs.mkdirSync(output,{recursive:true})
 const folder=fs.mkdtempSync(path.join(output,'runtime-'))
 console.log(folder)
 const {app,id,version}=await fixture(folder,true)
 const request=r=>app.api.runtime(id,r)
 const keys=process.argv.slice(2).filter(k=>!k.startsWith('--'))
 const launch=process.argv.includes('--launch')
 const all=Object.entries(pins).flatMap(([v,p])=>Object.keys(p.loaders).map(l=>l+'-'+v))
 const dirs=new Set()
 try{
   for(const key of keys.length?keys:all){
     const [loader,mc]=key.split('-'),target='java:'+loader
     const current=(await request({type:'inspect'})).targets.find(t=>t.id===target)
     await request({type:'configure',target,version:current.version,settings:{minecraft:mc}})
     const {state}=await request({type:launch?'run':'deploy',target,inputs:[]})
     assert.equal(state.phase,'complete',JSON.stringify(state.issue))
     assert.equal(state.info.version,mc)
     assert.equal(state.profile.version,mc)
     assert.equal(state.info.instance,pins[mc].loaders[loader])
     const file=fs.readdirSync(folder).find(f=>/^runtime-.+\.json$/.test(f))
     const config=JSON.parse(fs.readFileSync(path.join(folder,file)))
     const dir=path.join(folder,'java',instanceName(loader,config.owner,mc))
     assert(!dirs.has(dir));dirs.add(dir)
     const batch=await app.prepareItems(id,version,[loader],mc)
     assert.deepEqual(batch.issues,[])
     assert(fs.readFileSync(dir+'/mods/project.jar').equals(Buffer.from(batch.files[0].bytes)),key)
     console.log('DEPLOY',key,dir)
     if(!launch)continue
     try{
       const start=Date.now()
       while(true){
         await wait(1200)
         const status=(await request({type:'current'})).state
         if(!status.canExit||Date.now()-start>185000)throw Error('Startup failed '+key+' '+dir)
         const log=dir+'/logs/latest.log'
         if(!fs.existsSync(log))continue
         const lines=fs.readFileSync(log,'utf8')
         if(/Created: .*textures[\/\\]atlas|Created: .*textures-atlas|Forge Mod Loader has successfully loaded/i.test(lines)){
           await wait(4500)
           assert((await request({type:'current'})).state.canExit)
           console.log('CLIENT',key)
           break
         }
       }
     }finally{
       if((await request({type:'current'})).state.canExit)await request({type:'stop',run:state.id})
     }
     assert.equal((await request({type:'current'})).state.launch,'exited')
     assert(!fs.existsSync(dir+'/mods/project.jar'))
   }
 }finally{await app.dispose()}
 console.log('PASS',dirs.size)
}
main().catch(e=>{console.error(e);process.exitCode=1})
