const fs=require('node:fs'),path=require('node:path')
const {get,root,launcher,json,mapPool}=require('../portable/prepare.cjs')
const forge='https://maven.minecraftforge.net/',neo='https://maven.neoforged.net/releases/'
const targets=require('../../electron/application/javaTargets.json')
const pins=Object.fromEntries(Object.entries(targets).flatMap(([v,{loaders}])=>
 Object.entries(loaders).filter(([id])=>id!=='fabric').map(([id,version])=>[id+'-'+v,version])))
const where=key=>path.join(root,'loaders',key)
function config(key){
 if(!Object.hasOwn(pins,key))throw Error('Unknown target '+key)
 const [loader,v]=key.split('-'),ver=pins[key],isNeo=loader==='neoforge'
 const art=isNeo&&v!=='1.20.1'?'neoforge':'forge'
 const coord=art==='forge'?v+'-'+ver:ver
 return {loader,v,ver,isNeo,coord,art,place:where(key),prefix:isNeo?neo:forge,
   maven:'net/'+(isNeo?'neoforged':'minecraftforge')+'/'+art+'/'+coord+'/'+art+'-'+coord}
}
async function installer(key){
 const {prefix,maven,v}=config(key)
 const name=maven+'-installer.jar',dest='loaders/'+key+'/installer.jar'
 const sha=fs.readFileSync(await get(prefix+name+'.sha1',dest+'.sha1'),'utf8').trim().split(/\s+/)[0]
 await get(prefix+name,dest,sha)
 console.log('Installer',key)
}
async function vanilla(v){
 const d=json(path.join(root,'manifest.json')).versions.find(r=>r.id===v)
 const info=json(await get(d.url,v+'/game.json',d.sha1))
 const jobs=[],cp=[]
 function queue(f,a){jobs.push(()=>get(a.url,f,a.sha1,path.join(launcher,f)))}
 queue('versions/'+v+'/'+v+'.jar',info.downloads.client)
 if(info.downloads.client_mappings)queue(v+'/mojang.txt',info.downloads.client_mappings)
 queue('assets/indexes/'+info.assetIndex.id+'.json',info.assetIndex)
 for(const lib of info.libraries){
   if(lib.rules&&!lib.rules.reduce((ok,r)=>!r.os||r.os.name==='windows'?r.action==='allow':ok,false))continue
   for(const a of [lib.downloads.artifact,lib.downloads.classifiers?.['natives-windows']]){
     if(!a||/natives-(?:windows-(arm64|x86)|osx|linux|macos)/.test(a.path))continue
     const f='libraries/'+a.path
     queue(f,a);cp.push(f)
   }
 }
 if(!fs.existsSync(root+'/'+v+'/deps.json'))fs.writeFileSync(root+'/'+v+'/deps.json',JSON.stringify({v,cp},null,2))
 await mapPool(jobs,5,f=>f())
 console.log('Game',v)
}
async function main(keys){
 await mapPool(keys,5,installer)
 await mapPool([...new Set(keys.map(k=>config(k).v))],2,vanilla)
}
if(require.main===module)main(process.argv.length>2?process.argv.slice(2):Object.keys(pins))
module.exports={config,pins,where,forge,neo}
