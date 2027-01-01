/** Derive availability from Mojang's data generator, not guesses based on game version. */
const fs=require('node:fs'),path=require('node:path')
const {json,mapPool}=require('./prepare.cjs')
const {paths,jdk,remap}=require('./remap.cjs')
const targets=require('../../electron/application/javaTargets.json')
const exec=require('node:util').promisify(require('node:child_process').execFile)
const out=path.resolve(__dirname,'../../electron/platforms/java')
async function classic(v,java){
 const {cwd,libs,client}=paths(v),n=+v.split('.')[1]
 const vanilla=cwd+'/vanilla.jar',map=cwd+'/../loaders/forge-'+v+'/names'
 if(!fs.existsSync(vanilla))await remap(v,client,vanilla,map,'official','named')
 const source=fs.readFileSync(__dirname+'/../loaders/VanillaRegistry.java','utf8')
 fs.writeFileSync(cwd+'/VanillaRegistry.java',require('./build.cjs').select(source,n))
 const cp=['.',vanilla,...libs].join(path.delimiter)
 await exec(jdk+'/javac',['-proc:none','--release','8','-cp',cp,'VanillaRegistry.java'],{cwd})
 await exec(java+'/java',['-cp',cp,'VanillaRegistry'],{cwd})
 const result={}
 for(const key of ['item','block']){
   const ids=new Set(fs.readFileSync(cwd+'/'+key+'.ids','utf8').trim().split(/\r?\n/))
   if(ids.size<200||!ids.has('minecraft:stone'))throw Error('Invalid '+v+' '+key)
   result[key]=ids
 }
 return result
}
async function main(){
 const versions=Object.keys(targets).filter(v=>targets[v].pack<46)
 const rows={}
 await mapPool([...versions].reverse(),1,async v=>{
   const {cwd,client,libs}=paths(v),file=cwd+'/generated/reports/registries.json'
   const java=targets[v].java===8?path.join(require('./prepare.cjs').launcher,'runtime/jre-legacy/bin'):targets[v].java===21?jdk:'C:/Program Files/Java/jdk-17/bin'
   if(!targets[v].yarn){
     rows[v]=await classic(v,java)
     console.log(v,rows[v].item.size,rows[v].block.size)
     return
   }
   if(!fs.existsSync(file)){
     await exec(java+'/java',['-Xmx1200m','-Djava.util.concurrent.ForkJoinPool.common.parallelism=2','-cp',[client,...libs].join(path.delimiter),'net.minecraft.data.Main','--reports'],{cwd,maxBuffer:8e6})
   }
   const data=json(file)
   rows[v]={}
   for(const key of ['item','block']){
     rows[v][key]=new Set(Object.keys(data['minecraft:'+key].entries))
     if(rows[v][key].size<400)throw Error('Invalid '+v+' '+key)
   }
   console.log(v,rows[v].item.size,rows[v].block.size)
 })
 if(process.exitCode)return
 const availability={}
 for(const key of ['item','block']){
   const ids=key==='item'?require(out+'/vanilla-items-1.21.4.json'):require('../../electron/worldgen/vanilla-1.21.4.json').block
   const groups={}
   for(const id of ids){
     const absent=versions.filter(v=>!rows[v][key].has('minecraft:'+id)).join(',')
     if(absent)(groups[absent]??=[]).push(id)
   }
   availability[key]=groups
 }
 fs.writeFileSync(out+'/unavailable.json',JSON.stringify(availability,null,2)+'\n')
}
main()
