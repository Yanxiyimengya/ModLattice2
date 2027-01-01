const {root,versions,json,mapPool}=require('./prepare.cjs')
const fs=require('node:fs'),path=require('node:path')
const {unzipSync}=require('fflate')
const exec=require('node:util').promisify(require('node:child_process').execFile)
const jdk=process.env.ML_JDK||'C:/Program Files/Java/jdk-22/bin'
const tiny=root+'/maven/net/fabricmc/tiny-remapper/0.10.4/tiny-remapper-0.10.4-fat.jar'
const maven=name=>root+'/maven/net/fabricmc/'+name+'.jar'
function paths(v){
 const cwd=path.join(root,v)
 const {cp,y}=json(cwd+'/deps.json')
 const client=path.join(root,'versions',v,v+'.jar')
 const libs=cp.map(f=>path.join(root,f))
 const loader=json(root+'/loader.json').libraries.map(({name})=>{
   const [g,a,ver]=name.split(':'),t=a==='intermediary'?v:ver
   return path.join(root,'maven',g.replaceAll('.','/'),a,t,a+'-'+t+'.jar')
 })
 return {cwd,y,client,libs,loader}
}
async function remap(v,input,output,map,from,to,...cp){
 const {cwd}=paths(v)
 await exec(jdk+'/java',['-XX:ActiveProcessorCount=4','-Xmx1700M','-jar',tiny,input,output,map+'.tiny',from,to,...cp],{cwd,maxBuffer:16e6})
}
async function prepare(v){
 const {cwd,y,client}=paths(v)
 for(const [name,f] of Object.entries({game:'intermediary/'+v+'/intermediary-'+v+'-v2',yarn:'yarn/'+y+'/yarn-'+y+'-v2'})){
   const bytes=unzipSync(fs.readFileSync(maven(f)))['mappings/mappings.tiny']
   fs.writeFileSync(cwd+'/'+name+'.tiny',bytes)
 }
 const need=name=>!fs.existsSync(cwd+'/'+name)||fs.statSync(cwd+'/'+name).size<1000
 if(need('inter.jar'))await remap(v,client,'inter.jar','game','official','intermediary')
 if(need('named.jar'))await remap(v,'inter.jar','named.jar','yarn','intermediary','named')
 if(need('fapi.jar')&&!need('api.jar'))await remap(v,'api.jar','fapi.jar','yarn','intermediary','named','inter.jar')
 console.log(v,'ready')
}
if(require.main===module)mapPool(process.argv.length>2?process.argv.slice(2):versions,3,prepare)
module.exports={paths,remap,jdk}
