const fs=require('node:fs'),path=require('node:path')
const {root}=require('../../runtime-java/portable/prepare.cjs')
const {openProject}=require('../../dist-electron/hosts/node')
const {itemPublisher}=require('../../dist-electron/composition')
async function main(folder,keys){
 const publish=itemPublisher()
 const {snapshot}=await openProject(path.resolve(folder))
 const name=keys.includes('--storage')?'storage.jar':keys.includes('--advanced')?'advanced.jar':'project.jar'
 for(const key of keys.filter(k=>!k.startsWith('--'))){
   const [loader,v]=key.split('-')
   const f=await publish(snapshot,loader,v)
   const dir=path.join(root,'loaders',key)
   fs.mkdirSync(dir,{recursive:true})
   fs.writeFileSync(dir+'/'+name,f.bytes)
   console.log(f.name,f.bytes.length)
 }
}
if(require.main===module)main(process.argv[2],process.argv.slice(3))
