const fs=require('node:fs'),path=require('node:path')
const {unzipSync,zipSync}=require('fflate')
const {root,mapPool}=require('../portable/prepare.cjs')
const {paths,jdk,remap}=require('../portable/remap.cjs')
const {profile}=require('./provision.cjs')
const targets=require('../../electron/application/javaTargets.json')
const {pins,config}=require('./fetch.cjs')
const exec=require('node:util').promisify(require('node:child_process').execFile)
const tiny=root+'/maven/net/fabricmc/tiny-remapper/0.10.4/tiny-remapper-0.10.4-fat.jar'
async function mapped(key,ns){
 const {v,place,universal,data}=profile(key),{cwd}=paths(v)
 const map=place+'/names',out=place+'/'+ns+'.jar'
 if(fs.existsSync(out)&&fs.statSync(out).size>1e6)return
 const srg=data.MERGED_MAPPINGS||data.MAPPINGS||'-'
 if(!fs.existsSync(map+'.tiny'))await exec(jdk+'/java',['-XX:ActiveProcessorCount=3','-cp',tiny,path.join(__dirname,'Join.java'),srg,map+'.tiny'],{cwd})
 const parts=[data.MC_SRG,data.PATCHED,universal].filter(Boolean)
 const merged={}
 for(const part of parts)Object.assign(merged,unzipSync(fs.readFileSync(part),{filter:f=>f.name.endsWith('.class')&&!f.name.endsWith('module-info.class')}))
 fs.writeFileSync(place+'/input.jar',zipSync(merged,{level:0}))
 if(v.startsWith('1.21.')&&ns==='mojang'){fs.copyFileSync(place+'/input.jar',out);return}
 try{await remap(v,place+'/input.jar',out,ns==='named'?interMap(map):map,'srg',ns)}
 catch(e){throw Error(key+' '+(e.stdout+e.stderr).slice(-760))}
 console.log(key,ns)
}
if(require.main===module){
 const args=process.argv.slice(2)
 mapPool(args.length?args:Object.keys(pins).filter(k=>targets[config(k).v].yarn),2,k=>mapped(k,targets[config(k).v].scripts?'mojang':'named'))
}
// Intermediary only maps the declaring method. Overrides inherit that name via
// TinyRemapper's hierarchy, never fill a missing override with its obfuscated name.
function interMap(map){
 const file=map+'-inter'
 const text=fs.readFileSync(map+'.tiny','utf8').split('\n').filter(line=>{
   if(!line.startsWith('\t'))return true
   const row=line.split('\t')
   return row[6]!==row[3]||row[6].length>3||row[6]===row[5]&&row[6]===row[4]
 }).join('\n')
 fs.writeFileSync(file+'.tiny',text)
 return file
}
module.exports={mapped,tiny,interMap}
