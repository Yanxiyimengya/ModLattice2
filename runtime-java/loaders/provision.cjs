/** Reproduce the client-side installer steps in an isolated, launcher-independent directory. */
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const {unzipSync}=require('fflate')
const exec=require('node:util').promisify(require('node:child_process').execFile)
const {get,root,launcher,mapPool}=require('../portable/prepare.cjs')
const {config,pins}=require('./fetch.cjs')
const libraries=path.join(root,'libraries')
const jar=name=>{
 const [m,ext='jar']=name.split('@'),[g,a,v,c]=m.split(':')
 return path.join(libraries,g.replaceAll('.','/'),a,v,a+'-'+v+(c?'-'+c:'')+'.'+ext)
}
const hash=b=>crypto.createHash('sha1').update(b).digest('hex')
const read=(file,name)=>Buffer.from(unzipSync(fs.readFileSync(file),{filter:f=>f.name===name})[name])
function profile(key){
 const conf=config(key),{place,v}=conf,installer=place+'/installer.jar'
 const p=JSON.parse(read(installer,'install_profile.json')),version=JSON.parse(read(installer,'version.json'))
 const data={MINECRAFT_JAR:path.join(root,'versions',v,v+'.jar'),SIDE:'client',ROOT:root,LIBRARY_DIR:libraries,INSTALLER:installer}
 const resolve=s=>s.startsWith('[')?jar(s.slice(1,-1)):s.startsWith("'")?s.slice(1,-1):s.startsWith('/')?path.join(place,s):s.replace(/\{(\w+)\}/g,(_,k)=>data[k]||(()=>{throw Error('Unknown variable '+k)})())
 for(const [k,x] of Object.entries(p.data))data[k]=resolve(x.client)
 const jars=version.libraries.map(l=>path.join(libraries,l.downloads.artifact.path))
 const universal=[...p.libraries,...version.libraries].find(l=>l.name.endsWith(':universal')||v==='1.12.2'&&l.name===p.path)
 return {...conf,installer,p,version,data,resolve,jars,universal:jar(universal.name)}
}
async function dependencies(keys){
 const jobs=new Map()
 for(const key of keys){
   const {p,version,installer,data,place}=profile(key)
   for(const l of [...p.libraries,...version.libraries]){
     const a=l.downloads.artifact,f='libraries/'+a.path,to=path.join(root,f)
     if(to===data.PATCHED)continue
     jobs.set(f,async()=>{
       if(a.url)return get(a.url,f,a.sha1,path.join(launcher,f))
       const b=read(installer,'maven/'+a.path)
       if(hash(b)!==a.sha1)throw Error('Bad embedded file '+f)
       fs.mkdirSync(path.dirname(to),{recursive:true})
       fs.writeFileSync(to,b)
     })
   }
   if(data.BINPATCH){
     fs.mkdirSync(path.dirname(data.BINPATCH),{recursive:true})
     fs.writeFileSync(data.BINPATCH,read(installer,p.data.BINPATCH.client.slice(1)))
   }
   fs.writeFileSync(place+'/profile.json',JSON.stringify(version,null,2))
 }
 console.log(jobs.size+' dependencies')
 await mapPool([...jobs.values()],8,f=>f())
}
async function install(key){
 const {p,data,place,resolve,v}=profile(key)
 for(const step of p.processors){
   if(step.sides&&!step.sides.includes('client'))continue
   const args=step.args.map(resolve)
   if(args.includes('CREATE_PARENTS'))continue
   const outputs=['--output','--slim','--extra','--out-jar'].filter(x=>args.includes(x)).map(x=>args[args.indexOf(x)+1])
   for(const out of outputs)fs.mkdirSync(path.dirname(out),{recursive:true})
   if(outputs.length&&outputs.every(f=>fs.existsSync(f)&&fs.statSync(f).size>0))continue
   if(args.includes('DOWNLOAD_MOJMAPS')){fs.copyFileSync(path.join(root,v,'mojang.txt'),data.MOJMAPS);continue}
   const main=read(jar(step.jar),'META-INF/MANIFEST.MF').toString().replace(/\r?\n /g,'').match(/^Main-Class: (.+)/m)[1].trim()
   console.log(key,step.jar)
   try{
     await exec(process.env.ML_INSTALL_JAVA||'C:/Program Files/Java/jdk-17/bin/java.exe',['-Xmx1500M','-XX:ActiveProcessorCount=4','-cp',[step.jar,...step.classpath].map(jar).join(';'),main,...args],{cwd:place,windowsHide:true,maxBuffer:32e6})
   }catch(e){
     for(const f of outputs)if(fs.existsSync(f))fs.renameSync(f,f+'.failed')
     throw Error(key+' '+step.jar+' '+(e.stdout+' '+e.stderr).slice(-1200))
   }
 }
 console.log(key,'patched')
}
if(require.main===module){
 const args=process.argv.slice(2),names=args.filter(s=>!s.startsWith('--')),keys=names.length?names:Object.keys(pins)
 ;(async()=>{
   if(!args.includes('--offline'))await dependencies(keys)
   if(!args.includes('--fetch-only')&&!process.exitCode)await mapPool(keys,1,install)
 })()
}
module.exports={profile,jar,libraries,read}
