// Maintainer-only compiler. No Minecraft classes, mappings or toolchain are shipped.
const fs = require('node:fs')
const path = require('node:path')
const {execFileSync} = require('node:child_process')
const {createHash} = require('node:crypto')
const {brotliCompressSync} = require('node:zlib')
const config = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
const out = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'ml-items-'))
const result = {}
const dependencies=require('../../electron/platforms/java/client-lock.json')
const game=config.gameDir || path.resolve(config.named.slice(0,config.named.replaceAll('\\','/').indexOf('/libraries/')))
const network=dependencies.cp.fabric.filter(k=>/commons-lang3|netty-(buffer|common|transport)\/|com\/mojang\/authlib\//.test(k)).map(k=>path.resolve(game,k))
const sources = ['Items','Terrain','Effect','Visuals','PlayerPoses','PlayerPoseMixin','Motion','ScriptVM','ScriptValues','ScriptForms','ScriptProtocol','ScriptNetwork','ClientScripts','FormScreen','ScriptEvents','ScriptHooks','ExplosionMixin','ProjectileMixin','FabricPlacementMixin','ScriptCommands','ScriptAsync','ScriptObjects','ScriptInventory','ScriptState','Scripts','FabricItems','ForgeItems','NeoForgeItems','Remap']
const mixin=config.mixin||path.join(game,'libraries/org/spongepowered/mixin/0.8.7/mixin-0.8.7.jar')
const digest = createHash('sha256')
for (const name of sources) digest.update(fs.readFileSync(path.join(__dirname,name+'.java'),'utf8').replaceAll('\r\n','\n'))
for (const [id,entry] of Object.entries({fabric:'FabricItems',forge:'ForgeItems',neoforge:'NeoForgeItems'})) {
  const classes = path.join(out,id)
  const mapped = path.join(out,'mapped')
  const args = ['-proc:none','--release','21','-g:none','-d',classes,'-cp',[config[id],mixin,...network].join(path.delimiter),...sources.slice(0,-4).filter(name=>id==='fabric'||name!=='FabricPlacementMixin').map(n=>n+'.java'),entry+'.java']
  const file = path.join(out,id+'.args')
  fs.writeFileSync(file,args.map(x=>JSON.stringify(x)).join('\n'))
  const run = (executable,params)=>execFileSync(executable,params,{cwd:__dirname,stdio:'inherit'})
  run(config.javac,['@'+file])
  if(id==='fabric') run(config.java,['-cp',config.tiny,'Remap.java',config.mappings,config.intermediary,config.named,classes,mapped])
  const dir=path.join(id==='fabric'?mapped:classes,'org/modlattice/items')
  result[id] = Object.fromEntries(fs.readdirSync(dir,{recursive:true}).map(n=>n.replaceAll('\\','/')).filter(f=>f.endsWith('.class')).sort().map(name=>
    ['org/modlattice/items/'+name, fs.readFileSync(path.join(dir,name)).toString('base64')]))
}
// One dictionary across all three targets compresses identical class bodies.
const packed=brotliCompressSync(Buffer.from(JSON.stringify(result))).toString('base64')
fs.writeFileSync(path.join(__dirname,'../../electron/platforms/java/classes.json'),
  JSON.stringify({source:digest.digest('hex'),packed},null,2)+'\n')
