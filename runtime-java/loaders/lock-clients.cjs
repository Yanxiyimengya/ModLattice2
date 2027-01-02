// Maintainer step after provisioning the same installation used by the game checks.
// Only relative paths, digests and fixed loader entry points ship with the editor.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const {root,json}=require('../portable/prepare.cjs')
const {paths}=require('../portable/remap.cjs')
const {profile}=require('./provision.cjs')
const pins=require('../../electron/application/javaTargets.json')
const hashes={},targets={}
function pin(file){
 const name=path.relative(root,file).replaceAll('\\','/')
 if(!/^(libraries|versions|maven|assets\/indexes)\//.test(name))throw Error(name)
 hashes[name]??=crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
 return name
}
const artifact=f=>path.dirname(path.dirname(f))
for(const [v,p] of Object.entries(pins))for(const [id,version] of Object.entries(p.loaders)){
 const {cwd,client,libs,loader}=paths(v)
 const key=id+'-'+v,fabric=id==='fabric',cf=fabric?null:profile(key)
 const index=json(cwd+'/game.json').assetIndex.id
 const overrides=new Set(cf?.jars.map(artifact))
 const cp=fabric?[...loader,client,...libs.filter(f=>!f.replaceAll('\\','/').includes('/org/ow2/asm/'))]:
   [...new Set(cf.jars),...libs.filter(f=>!overrides.has(artifact(f))),...cf.data.MC_OFF?[]:[client]]
 const extra=cf?['PATCHED','MC_EXTRA','MC_SRG','MC_SLIM','MC_OFF'].map(k=>cf.data[k]).filter(f=>f&&fs.existsSync(f)&&!cp.includes(f)):[]
 const jvm=cf?.version.arguments?.jvm??[]
 const modules=jvm.indexOf('-p')
 if(modules>=0)for(const name of jvm[modules+1].split('$'+'{classpath_separator}')){
   const file=path.join(root,name.replace('$'+'{library_directory}','libraries'))
   if(!cp.includes(file))extra.push(file)
 }
 const mods=fabric?json(cwd+'/modules.json').map(f=>pin(path.join(root,'maven',f))):[]
 const main=cf?.version.mainClass||'net.fabricmc.loader.impl.launch.knot.KnotClient'
 const args=v==='1.12.2'?['--tweakClass','net.minecraftforge.fml.common.launcher.FMLTweaker']:cf?.version.arguments?.game??[]
 targets[key]={version,main,cp:cp.map(pin),extra:extra.map(pin),mods,jvm,args,index}
 pin(path.join(root,'assets/indexes',index+'.json'))
}
const bytes=Buffer.from(JSON.stringify({hashes,targets}))
const packed=require('node:zlib').brotliCompressSync(bytes).toString('base64')
fs.writeFileSync(path.resolve(__dirname,'../../electron/platforms/java/clients.json'),JSON.stringify({packed})+'\n')
console.log(Object.keys(targets).length,'clients',Object.keys(hashes).length,'files',packed.length)
