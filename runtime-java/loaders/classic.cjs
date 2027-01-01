const fs=require('node:fs')
const {zipSync,unzipSync}=require('fflate')
const {profile,read}=require('./provision.cjs')
const {root,maven,mapPool}=require('../portable/prepare.cjs')
const {forge}=require('./fetch.cjs')
const {remap}=require('../portable/remap.cjs')
async function classic(key){
 const {v,place,universal,data,jars}=profile(key)
 const early=v==='1.12.2',stable=early?'39-1.12':'47-1.13.2'
 const file=await maven('de/oceanlabs/mcp/mcp_stable/'+stable+'/mcp_stable-'+stable+'.zip',forge)
 const named=new Map()
 for(const name of ['methods','fields'])for(const row of read(file,name+'.csv').toString().split(/\r?\n/)){
   const [srg,mcp]=row.split(',')
   if(mcp)named.set(srg,mcp)
 }
 const mapping=early?read(await maven('de/oceanlabs/mcp/mcp/1.12.2/mcp-1.12.2-srg.zip',forge),'joined.srg').toString():fs.readFileSync(data.MAPPINGS,'utf8')
 const classes=new Map(),members=new Map()
 let owner
 for(const line of mapping.split(/\r?\n/)){
   if(early){
     const [type,f,d,m]=line.split(' ')
     if(type==='CL:')classes.set(f,d)
     else if(type==='FD:'||type==='MD:'){
       const to=m||d
       members.set(f+(m?d:''),to.slice(to.lastIndexOf('/')+1))
     }
   }else{
     const [a,b,c]=line.trim().split(' ')
     if(!line.startsWith('\t')){owner=a;classes.set(a,b)}
     else members.set(owner+'/'+a+(c?b:''),c||b)
   }
 }
 // TSRG/SRG omit field descriptors. Read them from the client rather than guessing.
 if(early){
   const exec=require('node:util').promisify(require('node:child_process').execFile)
   const {jdk}=require('../portable/remap.cjs'),{launcher}=require('../portable/prepare.cjs')
   const cp=[place,universal,jars.find(f=>f.includes('lzma-0.0.1.jar'))].join(';')
   await exec(jdk+'/javac',['--release','8','-proc:none','-d',place,'-cp',cp,__dirname+'/Patch12.java'])
   await exec(launcher+'/runtime/jre-legacy/bin/java.exe',['-cp',cp,'Patch12',universal,data.MINECRAFT_JAR,place+'/patched.jar'])
 }
 const parts=early?[data.MINECRAFT_JAR,place+'/patched.jar',universal]:[data.MC_SRG,data.PATCHED,universal]
 const merged={}
 for(const f of parts)Object.assign(merged,unzipSync(fs.readFileSync(f),{filter:f=>f.name.endsWith('.class')}))
 fs.writeFileSync(place+'/input.jar',zipSync(merged,{level:0}))
 const headers=unzipSync(fs.readFileSync(data.MINECRAFT_JAR),{filter:f=>f.name.endsWith('.class')})
 const out=['tiny\t2\t0\tofficial\tsrg\tnamed']
 for(const [name,to] of classes){
   if(!name||!to)continue
   out.push(['c',name,to,to].join('\t'))
   const bytes=headers[name+'.class']
   if(!bytes)continue
   for(const [m,desc] of signatures(Buffer.from(bytes))){
     const method=desc.startsWith('(')
     const srg=members.get(name+'/'+m+(method?desc:''))
     if(srg)out.push(['',method?'m':'f',desc,m,srg,named.get(srg)||srg].join('\t'))
   }
 }
 fs.writeFileSync(place+'/names.tiny',out.join('\n')+'\n')
 try{await remap(v,place+'/input.jar',place+'/named.jar',place+'/names',early?'official':'srg','named')}
 catch(e){throw Error((e.stdout+e.stderr).slice(-900))}
 console.log(key,'named')
}
function signatures(b){
 let pos=8
 function u2(){const s=b.readUInt16BE(pos);pos+=2;return s}
 const size=u2(),pool=[],result=[]
 for(let i=1;i<size;i++){
   const tag=b[pos++]
   if(tag===1){const size=u2();pool[i]=b.toString('utf8',pos,pos+size);pos+=size}
   else{pos+=({3:4,4:4,5:8,6:8,7:2,8:2,9:4,10:4,11:4,12:4,15:3,16:2,17:4,18:4,19:2,20:2})[tag];if(tag===5||tag===6)i++}
 }
 pos+=6
 const n=u2()
 pos+=n*2
 for(let k=0;k<2;k++){
   const count=u2()
   for(let i=0;i<count;i++){
     pos+=2
     result.push([pool[u2()],pool[u2()]])
     const attrs=u2()
     for(let a=0;a<attrs;a++)pos+=6+b.readUInt32BE(pos+2)
   }
 }
 return result
}
mapPool(['forge-1.12.2','forge-1.13.2'],2,classic)
