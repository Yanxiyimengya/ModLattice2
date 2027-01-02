// Register the local game cache for the editor. No account data or JVM arguments.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const {root,launcher}=require('../portable/prepare.cjs')
const {jdk}=require('../portable/remap.cjs')
const {hashes}=JSON.parse(require('node:zlib').brotliDecompressSync(Buffer.from(require('../../electron/platforms/java/clients.json').packed,'base64')))
const homes={8:process.env.ML_JAVA8_HOME||path.join(launcher,'runtime/jre-legacy'),17:path.dirname(process.env.ML_JDK17||'C:/Program Files/Java/jdk-17/bin'),21:path.dirname(jdk)}
for(const [ver,home] of Object.entries(homes)){
 const release=fs.readFileSync(path.join(home,'release'),'utf8').match(/^JAVA_VERSION="(?:1\.)?(\d+)/m)?.[1]
 if(release!==ver&&!(ver==='21'&&release==='22'))throw Error('Expected Java '+ver+' at '+home)
 fs.accessSync(path.join(home,'bin/javaw.exe'))
}
for(const [name,hash] of Object.entries(hashes)){
 if(crypto.createHash('sha256').update(fs.readFileSync(path.join(root,name))).digest('hex')!==hash)throw Error('Mismatch: '+name)
}
const file=path.join(process.env.LOCALAPPDATA,'ModLattice','java','multi.json')
const data=JSON.stringify({root,homes})
fs.mkdirSync(path.dirname(file),{recursive:true})
if(!fs.existsSync(file))fs.writeFileSync(file,data,{flag:'wx'})
else if(fs.readFileSync(file,'utf8')!==data)throw Error('Existing local configuration differs: '+file)
console.log('Ready',file,Object.keys(hashes).length,'verified dependencies')
