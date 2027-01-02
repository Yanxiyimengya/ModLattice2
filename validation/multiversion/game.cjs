/** Isolated client + integrated server. Never reads or changes launcher profiles or worlds. */
const {root,launcher,json,versions}=require('../../runtime-java/portable/prepare.cjs')
const {paths,jdk}=require('../../runtime-java/portable/remap.cjs')
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const {unzipSync,zipSync}=require('fflate')
const {spawn}=require('node:child_process')
async function game(key){
 const [platform,v]=key.includes('-')?key.split('-'):['fabric',key]
 const fabric=platform==='fabric',neo=platform==='neoforge'&&v!=='1.20.1'
 const {profile,libraries}=require('../../runtime-java/loaders/provision.cjs')
 const cf=fabric?null:profile(key)
 if(fabric&&!versions.includes(v))throw Error('Unlisted target')
 const {cwd:base,libs,client,loader}=paths(v)
 const build=key.includes('-')?path.join(root,'loaders',key):base
 const cwd=fs.mkdtempSync(path.join(build,'test-'))
 console.log('TESTDIR',cwd)
 const info=json(base+'/game.json'),major=info.javaVersion.majorVersion
 const java=major===8?path.join(launcher,'runtime/jre-legacy/bin'):major===21?jdk:'C:/Program Files/Java/jdk-17/bin'
 const mods=cwd+'/mods/',natives=cwd+'/natives'
 fs.mkdirSync(natives);fs.mkdirSync(mods)
 const advanced=process.argv.includes('--advanced')||key.includes('-')&&require('../../electron/application/javaTargets.json')[v].scripts
 const checkWorld=process.argv.includes('--world')
 const machine=process.argv.includes('--machine')
 const storage=machine||process.argv.includes('--storage')
 const jar=fs.readFileSync(build+(machine?'/machine.jar':storage?'/storage.jar':checkWorld?'/world.jar':advanced?'/advanced.jar':'/project.jar'))
 fs.writeFileSync(mods+'project.jar',jar)
 const menu=machine?['1.12.2','1.21.4'].includes(v):storage&&process.argv.includes('--menu')
 const probe=unzipSync(fs.readFileSync(build+(machine?'/machine-probe.jar':menu?'/menu-probe.jar':storage?'/storage-probe.jar':advanced?'/advanced-probe.jar':'/probe.jar')))
 if(fabric)probe['fabric.mod.json']=Buffer.from(JSON.stringify({schemaVersion:1,id:'mlcheck',version:'1.0.0',environment:'client',entrypoints:{client:['org.modlattice.verify.Check']}}))
 else probe['META-INF/'+(neo?'neoforge.':'')+'mods.toml']=Buffer.from('modLoader="javafml"\nloaderVersion="[1,)"\nlicense="All Rights Reserved"\n[[mods]]\nmodId="mlcheck"\nversion="1.0.0"\ndisplayName="ML Check"\n')
 probe['pack.mcmeta']=Buffer.from(JSON.stringify({pack:{pack_format:require('../../electron/application/javaTargets.json')[v].pack,description:'ML Check'}}))
 fs.writeFileSync(mods+'check.jar',zipSync(probe))
 if(fabric)for(const f of json(base+'/modules.json'))fs.copyFileSync(path.join(root,'maven',f),mods+path.basename(f))
 for(const lib of libs.filter(f=>f.endsWith('natives-windows.jar'))){
   for(const [name,b] of Object.entries(unzipSync(fs.readFileSync(lib))))if(name.endsWith('.dll')&&!name.includes('x86/'))fs.writeFileSync(natives+'/'+path.basename(name),b)
 }
 const index=info.assetIndex.id
 const local=path.join(launcher,'assets'),idx='/indexes/'+index+'.json'
 const assets=fs.existsSync(local+idx)&&crypto.createHash('sha1').update(fs.readFileSync(local+idx)).digest('hex')===info.assetIndex.sha1?local:root+'/assets'
 if(assets!==local)for(const [key,{hash}] of Object.entries(json(assets+idx).objects)){
   if(!/^minecraft\/(font\/|lang\/en_us\.json|icons\/|textures\/)/.test(key))continue
   const f='objects/'+hash.slice(0,2)+'/'+hash,src=path.join(launcher,'assets',f)
   if(fs.existsSync(src)&&!fs.existsSync(assets+'/'+f)){
     fs.mkdirSync(path.dirname(assets+'/'+f),{recursive:true})
     fs.copyFileSync(src,assets+'/'+f)
   }
 }
 fs.writeFileSync(cwd+'/options.txt','version:'+info.complianceLevel+'\nrenderDistance:3\nsimulationDistance:5\npauseOnLostFocus:false\nenableVsync:false\nmaxFps:40\nsoundCategory_master:0.0\nshowAutosaveIndicator:false\nonboardAccessibility:false\nskipMultiplayerWarning:true\ntutorialStep:none\nlang:en_us\nguiScale:2\n')
 // Loader pins its own ASM. Mojang also includes an older copy since 1.21.
 const artifact=f=>path.dirname(path.dirname(f))
 const overrides=new Set(cf?.jars.map(artifact))
 const cp=(fabric?[...loader,client,...libs.filter(f=>!f.replaceAll('\\','/').includes('/org/ow2/asm/'))]:
    [...new Set(cf.jars),...libs.filter(f=>!overrides.has(artifact(f))),...cf.data.MC_OFF?[]:[client]]).join(path.delimiter)
 const jvm=(cf?.version.arguments?.jvm||[]).map(s=>s.replaceAll('$'+'{library_directory}',libraries).replaceAll('$'+'{classpath_separator}',path.delimiter).replaceAll('$'+'{version_name}',v))
 const args=['-Xmx2350M',...major===8?['-XX:ParallelGCThreads=3','-Djava.util.concurrent.ForkJoinPool.common.parallelism=3']:['-XX:ActiveProcessorCount=4'],'-Djava.library.path='+natives,'-Dlog4j2.formatMsgNoLookups=true','-Dfile.encoding=UTF-8',
    ...jvm,'-cp',cp,cf?.version.mainClass||'net.fabricmc.loader.impl.launch.knot.KnotClient',...cf?.version.arguments?.game||[],...v==='1.12.2'?['--tweakClass','net.minecraftforge.fml.common.launcher.FMLTweaker']:[],
    '--version',v,'--gameDir',cwd,'--assetsDir',assets,'--assetIndex',index,
    '--accessToken','0','--uuid','244d4b50268647348cf9343803c3a333','--username','MLTester','--userType','legacy','--userProperties','{}','--width','960','--height','540']
 const child=spawn(java+'/java.exe',args,{cwd,windowsHide:true,stdio:['ignore','pipe','pipe']})
 const lines=[],file=cwd+'/client.log'
 let timer,passed=false
 const stop=(ms)=>{clearTimeout(timer);timer=setTimeout(()=>child.kill(),ms)}
 stop(480000)
 function log(b){
   fs.appendFileSync(file,b)
   for(const s of b.toString().split(/\r?\n/)){
     if(s.includes('[MLCHECK] ')){
       const marker=s.split('[MLCHECK] ').at(-1)
       lines.push(marker);console.log(v,marker)
       if(marker.startsWith('FAILED'))stop(1400)
       if(marker.startsWith('button No'))stop(5000)
       // Give the integrated server time to finish its chunk IO before
       // checking the actual on-disk contents of the storage fixture.
       if(marker==='COMPLETE'){passed=true;stop(storage?60000:4200)}
     }
     else if(/Caused by:|Exception in thread|Failed to start|Error loading|Mod resolution failed/.test(s))console.log(s.slice(-240))
   }
 }
 child.stdout.on('data',log);child.stderr.on('data',log)
 await new Promise((resolve,reject)=>{child.once('exit',resolve);child.once('error',reject)})
 clearTimeout(timer)
 if(!passed||!fs.existsSync(cwd+'/screenshots/result.png'))throw Error('Check '+file)
 if(menu&&(!lines.includes('PASS menu sync')||!fs.existsSync(cwd+'/screenshots/menu.png')))throw Error('Missing menu '+file)
 if(checkWorld&&!lines.some(s=>s.startsWith('PASS playerSpawn')&&s.includes('ml_world')))throw Error('Script world checks missing '+file)
 if(storage&&(!lines.includes(machine?'PASS machine entity':'PASS storage entity')||!lines.some(s=>s.startsWith('PASS playerSpawn')&&s.includes(machine?'ml_machine':'ml_storage'))))throw Error('Storage checks missing '+file)
 fs.writeFileSync(cwd+'/verified.json',JSON.stringify({mc:v,loader:platform,sha256:crypto.createHash('sha256').update(jar).digest('hex'),
   results:lines.filter(l=>l.startsWith('PASS '))},null,2))
 console.log('VERIFIED',v)
}
async function main(){
 const args=process.argv.slice(2).filter(k=>!k.startsWith('--'))
 const all=Object.entries(require('../../electron/application/javaTargets.json'))
   .filter(([,pin])=>!process.argv.includes('--world')||pin.classic).flatMap(([v,pin])=>Object.keys(pin.loaders).map(l=>l+'-'+v))
 for(const v of args.length?args:all)try{await game(v)}catch(e){console.error(e.message);process.exitCode=1}
}
if(require.main===module)main()
