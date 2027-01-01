/** Local build inputs only. No game code or mappings in published artifacts. */
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const exec=require('node:util').promisify(require('node:child_process').execFile)
const targets=require('../../electron/application/javaTargets.json')
const root=path.resolve(__dirname,'../../.cache/multi')
fs.mkdirSync(root,{recursive:true})
const fabric='https://maven.fabricmc.net/'
const launcher=path.resolve(process.env.APPDATA||'.','.minecraft')
const versions=Object.keys(targets).filter(v=>targets[v].loaders.fabric)
const hash=b=>crypto.createHash('sha1').update(b).digest('hex')
async function get(url,file,sha,local){
  const target=path.join(root,file)
  fs.mkdirSync(path.dirname(target),{recursive:true})
  if(fs.existsSync(target)&&(!sha||hash(fs.readFileSync(target))===sha))return target
  if(local&&fs.existsSync(local)&&sha&&hash(fs.readFileSync(local))===sha)fs.copyFileSync(local,target)
  else {
    await exec('curl.exe',['-fLsS','--connect-timeout','15','--max-time','200','--retry','2','-o',target+'.part',url])
    if(sha&&hash(fs.readFileSync(target+'.part'))!==sha)throw Error('hash mismatch '+file)
    fs.renameSync(target+'.part',target)
  }
  return target
}
const json=f=>JSON.parse(fs.readFileSync(f))
const remote=async(url,file)=>json(await get(url,file))
async function maven(file,prefix=fabric){
 const sha=fs.readFileSync(await get(prefix+file+'.sha1','maven/'+file+'.sha1'),'utf8').trim().split(/\s/)[0]
 return get(prefix+file,'maven/'+file,sha)
}
async function mapPool(jobs,n,fn){
 const queue=jobs.slice()
 await Promise.all(Array.from({length:n},async()=>{while(queue.length)try{await fn(queue.shift())}catch(e){console.error(e.message);process.exitCode=1}}))
}
async function main(){
 const manifest=await remote('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json','manifest.json')
 const files=new Map()
 await mapPool(process.argv.length>2?process.argv.slice(2):versions,6,async v=>{
   const d=manifest.versions.find(e=>e.id===v)
   const info=json(await get(d.url,v+'/game.json',d.sha1))
   const client=info.downloads.client
   const add=(f,a)=>files.set(f,()=>get(a.url,f,a.sha1,path.join(launcher,f)))
   add('versions/'+v+'/'+v+'.jar',client)
   const cp=[]
   for(const lib of info.libraries){
     if(lib.rules&&!lib.rules.reduce((ok,r)=>!r.os||r.os.name==='windows'?r.action==='allow':ok,false))continue
     const {artifact,classifiers}=lib.downloads
     for(const a of [artifact,classifiers?.['natives-windows']]){
       if(!a||/natives-(?:windows-(arm64|x86)|osx|linux|macos)/.test(a.path))continue
       const f='libraries/'+a.path;add(f,a);cp.push(f)
     }
   }
   const y=v+'+build.'+targets[v].yarn
   const api=targets[v].api
   console.log(v,y,api)
   fs.writeFileSync(path.join(root,v,'deps.json'),JSON.stringify({v,y,api,cp},null,2))
   for(const coord of ['intermediary/'+v+'/intermediary-'+v+'-v2','yarn/'+y+'/yarn-'+y+'-v2','fabric-api/fabric-api/'+api+'/fabric-api-'+api]){
     files.set(coord,()=>maven('net/fabricmc/'+coord+'.jar'))
   }
 })
 const base=versions[0],pin=targets[base].loaders.fabric
 if(versions.some(v=>targets[v].loaders.fabric!==pin))throw Error('Use matching Fabric Loader pins or provision per-target loader profiles')
 const loader=await remote('https://meta.fabricmc.net/v2/versions/loader/'+base+'/'+pin+'/profile/json','loader.json')
 if(!loader.libraries.some(lib=>lib.name==='net.fabricmc:fabric-loader:'+pin))throw Error('Stale loader.json in build cache')
 for(const lib of loader.libraries){
   const [g,a,v]=lib.name.split(':')
   if(a!=='intermediary')files.set(a,()=>maven(g.replaceAll('.','/')+'/'+a+'/'+v+'/'+a+'-'+v+'.jar',lib.url))
 }
 files.set('tiny',()=>maven('net/fabricmc/tiny-remapper/0.10.4/tiny-remapper-0.10.4-fat.jar'))
 let count=0
 await mapPool([...files.values()],10,async f=>{await f();if(++count%20===0)console.log(count,files.size)})
}
if(require.main===module)main()
module.exports={root,launcher,versions,get,json,remote,maven,mapPool}
