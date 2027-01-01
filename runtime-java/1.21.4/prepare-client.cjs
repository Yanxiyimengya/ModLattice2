// Provision a local test host using already installed libraries. Never read a
// launcher's profile, authentication store or JVM command line.
const fs=require('node:fs')
const path=require('node:path')
const {createHash}=require('node:crypto')
const lock=require('../../electron/platforms/java/client-lock.json')
const [game,javaHome,fabric]=process.argv.slice(2)
if(!game||!javaHome||!fabric||process.platform!=='win32')
  throw Error('prepare-client.cjs <.minecraft> <Java 21 home> <Fabric dependencies>')
const dir=path.join(process.env.LOCALAPPDATA,'ModLattice','java','1.21.4')
const bytes=file=>fs.readFileSync(file)
const digest=data=>createHash('sha256').update(data).digest('hex')
if(!/^JAVA_VERSION="21[."]/m.test(bytes(path.join(javaHome,'release')).toString()))throw Error('Java 21 required')
fs.accessSync(path.join(javaHome,'bin','java.exe'))
fs.accessSync(path.join(game,'assets/indexes/19.json'))
const output=new Map()
for(const [file,hash] of Object.entries(lock.hashes)){
  const local=file.startsWith('fabric/')
  const source=local?path.join(fabric,path.basename(file)):path.join(game,file)
  const data=bytes(source)
  if(digest(data)!==hash)throw Error('Mismatch: '+source)
  if(local)output.set(file,data)
}
output.set('client.json',Buffer.from(JSON.stringify({game:fs.realpathSync(game),javaHome:fs.realpathSync(javaHome)})))
fs.mkdirSync(path.join(dir,'fabric'),{recursive:true})
for(const [name,data] of output){
  const file=path.join(dir,name)
  if(fs.existsSync(file)){
    if(!bytes(file).equals(data))throw Error('Existing local configuration differs: '+file)
  } else fs.writeFileSync(file,data,{flag:'wx'})
}
console.log('Ready',dir,output.size-1,'Fabric files')
