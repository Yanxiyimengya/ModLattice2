const {root,versions,get,json,maven,mapPool}=require('./prepare.cjs')
const fs=require('node:fs'),path=require('node:path')
const {unzipSync,zipSync}=require('fflate')
const read=f=>unzipSync(fs.readFileSync(f))
const dir='net/fabricmc/fabric-api/'
async function main(){
 await mapPool(process.argv.length>2?process.argv.slice(2):versions,3,async v=>{
   const base=path.join(root,v), {api}=json(base+'/deps.json'), info=json(base+'/game.json')
   await get(info.assetIndex.url,'assets/indexes/'+info.assetIndex.id+'.json',info.assetIndex.sha1)
   await maven('net/fabricmc/intermediary/'+v+'/intermediary-'+v+'.jar')
   const p=dir+'fabric-api/'+api+'/fabric-api-'+api
   const top=read(path.join(root,'maven',p+'.jar'))
   const bundled=Object.keys(top).filter(f=>f.endsWith('.jar'))
   const parts=bundled.map(f=>unzipSync(top[f]))
   const files=[]
   if(!bundled.length){
     const xml=fs.readFileSync(await maven(p+'.pom'),'utf8')
     const deps=[...xml.matchAll(/<dependency>\s*<groupId>net\.fabricmc\.fabric-api<\/groupId>\s*<artifactId>([^<]+)<\/artifactId>\s*<version>([^<]+)<\/version>/g)]
     console.log(v,deps.length)
     await mapPool(deps,5,async ([_,a,t])=>{
       const f=dir+a+'/'+t+'/'+a+'-'+t+'.jar'
       parts.push(read(await maven(f)))
       files.push(f)
     })
     if(files.length!==deps.length||!files.length)throw Error('Missing Fabric modules '+v)
   }
   const classes={}
   for(const part of parts)for(const [k,b] of Object.entries(part))if(k.endsWith('.class'))classes[k]=b
   fs.writeFileSync(base+'/api.jar',zipSync(classes))
   fs.writeFileSync(base+'/modules.json',JSON.stringify([p+'.jar',...files.sort()]))
 })
}
main()
