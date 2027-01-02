const fs=require('node:fs'),path=require('node:path')
const {unzipSync,zipSync}=require('fflate')
const {mapPool,root}=require('../portable/prepare.cjs')
const {paths,jdk,remap}=require('../portable/remap.cjs')
const {profile}=require('./provision.cjs')
const targets=require('../../electron/application/javaTargets.json')
const exec=require('node:util').promisify(require('node:child_process').execFile)
const read=f=>fs.readFileSync(path.resolve(__dirname,f),'utf8').replaceAll('\r','')
const source='../1.21.4/'
const sourceList=fs.readdirSync(path.resolve(__dirname,source)).filter(f=>f.endsWith('.java')&&!['Remap.java','VanillaItemIds.java'].includes(f))
function modern(loader,v){
 const entry={forge:'ForgeItems',neoforge:'NeoForgeItems',fabric:'FabricItems'}[loader]
 const src={}
 for(const file of sourceList){
   if(/^(?:Forge|NeoForge|Fabric)Items/.test(file)&&file!==entry+'.java'||file==='FabricPlacementMixin.java'&&loader!=='fabric')continue
   src[file]=read(source+file)
 }
 return v==='1.21.4'?src:require('./modern.cjs')(src,loader,v)
}
async function compile(key,probe){
 const [loader,v]=key.split('-'),fabric=loader==='fabric',n=Number(v.split('.')[1])
 const pin=targets[v],{cwd,libs,loader:fab,client}=paths(v)
 const place=path.join(root,'loaders',key)
 fs.mkdirSync(place,{recursive:true})
 const cf=profile(fabric?'forge-'+v:key)
 if(!pin.loaders[loader])throw Error('Unsupported loader target '+key)
 const ns=probe||n<14?'named':'mojang',names=cf.place+'/names'
 const map=n>=14&&(fabric||ns==='named')?require('./maps.cjs').interMap(names):names
 const input=probe&&n>=14?cwd+'/named.jar':place+'/'+ns+'.jar',api=probe?cwd+'/fapi.jar':place+'/api.jar'
 if(fabric&&!probe){
    if(!fs.existsSync(input))await remap(v,client,input,map,'official',ns)
    if(!fs.existsSync(api))await remap(v,'api.jar',api,map,'intermediary',ns,'inter.jar')
 }
 const src=probe?{'Check.java':n<14?require('../portable/build.cjs').select(read('../../validation/multiversion/ClassicCheck.java'),n):
    require('./probe.cjs')(read('../../validation/multiversion/Check.java'),loader,v)}:
    n<14?require('./classicScripts.cjs')(require('./classicContent.cjs')(n),n):modern(v==='1.20.1'&&!fabric?'forge':loader,v)
 if(probe&&n>=14&&n<=18)src['Check.java']=src['Check.java'].replace('require(dimension,"dimension");',[
   'require(dimension,"dimension");',
   '        require(world.createExplosion(null,0,200,0,0f,net.minecraft.world.explosion.Explosion.DestructionType.NONE)!=null,"explosion");'
 ].join('\n'))
 if(probe&&n>=14)src['Check.java']=require('./probe.cjs').advanced(src['Check.java']).replace('getCommandTags()',n<20?'getScoreboardTags()':'getCommandTags()')
   .replace('executeWithPrefix(',n<19?'execute(':'executeWithPrefix(')
   .replace('options.allKeys',n<18?'options.keysAll':'options.allKeys')
   .replace('org.modlattice.items.Terrain',!fabric&&n<18?'org.modlattice.items.p_mlsugar.Terrain':'org.modlattice.items.Terrain')
 if(probe&&n>=14&&n<=15)src['Check.java']=src['Check.java']
   .replace('client.option.KeyBinding','client.options.KeyBinding').replace('k.getTranslationKey()','k.getId()')
   .replace('for(var d:server.getWorlds())if(d.getRegistryKey().getValue().equals(id("isles"))){',
     'if(net.minecraft.world.dimension.DimensionType.byId(id("isles"))!=null){var d=server.getWorld(net.minecraft.world.dimension.DimensionType.byId(id("isles")));')
 if(probe&&n===14)src['Check.java']=src['Check.java']
   .replaceAll('key.setPressed(','net.minecraft.client.options.KeyBinding.setKeyPressed(key.getDefaultKeyCode(),')
   .replace('Object rig=((MobEntityRenderer)render).getModel();','Object rig=((MobEntityRenderer)((Map<?,?>)field(render,"variants")).get(e.getType())).getModel();')
   .replace('rig=((Map<?,?>)field(rig,"variants")).get(e.getType());','')
 const machine=probe&&process.argv.includes('--machine')
 const storage=machine||probe&&process.argv.includes('--storage')
 if(storage){
   const test=n<14?[
    'net.minecraft.inventory.IInventory box=(net.minecraft.inventory.IInventory)world.getTileEntity(pos);',
    'require(box!=null&&box.getSizeInventory()==18,"storage entity");',
    'box.setInventorySlotContents(0,new ItemStack(item,3));'
   ]:[
    'net.minecraft.inventory.Inventory box=(net.minecraft.inventory.Inventory)world.getBlockEntity(pos);',
    'require(box!=null&&box.'+(n<=15?'getInvSize':'size')+'()==18,"storage entity");',
    'box.'+(n<=15?'setInvStack':'setStack')+'(0,new ItemStack(item,3));'
   ]
   src['Check.java']=src['Check.java'].replace(',"block");',',"block");\n            '+test.join('\n            '))
     .replace('"ml_spawn","ml_key"','"ml_storage","ml_spawn","ml_key"')
   if(machine)src['Check.java']=src['Check.java'].replace('==18,"storage entity"','==27,"machine entity"')
     .replace(/(box\.(?:setInventorySlotContents|setStack|setInvStack)\()0,/, '$110,')
     .replace('"ml_storage","ml_spawn"','"ml_machine","ml_storage","ml_spawn"')
 }
 const menu=machine?['1.12.2','1.21.4'].includes(v):storage&&process.argv.includes('--menu')
 if(menu)src['Check.java']=require('../../validation/multiversion/menu-probe.cjs')(src['Check.java'],v)
 if(machine&&menu)src['Check.java']=src['Check.java'].replace('slots.size()==54&&slots.get(17).getStack().getCount()==3',
    'slots.size()==63&&slots.get(10).getStack().getCount()==1&&slots.get(16).getStack().getCount()==3&&slots.get(13).getStack().getCount()==1&&slots.get(22).getStack().getCount()==21')
 const name=machine?'machine-probe':menu?'menu-probe':storage?'storage-probe':probe?'advanced-probe':n<20?'extended':'runtime'
 const out=fs.mkdtempSync(place+'/'+name+'-')
 const annotations=process.env.ML_JSR305||path.join(require('../portable/prepare.cjs').launcher,'libraries/com/google/code/findbugs/jsr305/3.0.2/jsr305-3.0.2.jar')
 const cp=[input,annotations,...(v==='1.21.4'?[path.join(require('../portable/prepare.cjs').launcher,'libraries/org/spongepowered/mixin/0.8.7/mixin-0.8.7.jar')]:[]),...fabric?[api,...fab]:[cf.universal,...cf.jars,...cf.p.libraries.filter(l=>/fml|language/.test(l.name)).map(l=>require('./provision.cjs').jar(l.name))],...libs].join(path.delimiter)
 const backport=pin.java===8
 const plugin=backport?require('./java8.cjs').args:[]
 if(backport)require('./java8.cjs').adapt(src)
 if(n<14&&src['Java8.java'])src['Java8.java']=src['Java8.java'].replace('org.modlattice.items','org.modlattice.portable')
 for(const [file,data] of Object.entries(src))fs.writeFileSync(out+'/'+file,data)
 const args=['-encoding','UTF-8','-proc:none',...plugin,'--release',String(pin.java),'-Xmaxerrs','800','-g:none','-cp',backport?cp+path.delimiter+plugin[1]:cp,'-d',out,...Object.keys(src).map(f=>out+'/'+f)]
 fs.writeFileSync(out+'/args',args.map(x=>JSON.stringify(x)).join('\n'))
 try{
   const compiler=backport?(process.env.ML_JDK17||'C:/Program Files/Java/jdk-17/bin'):jdk
   await exec(compiler+'/javac',['-J-XX:ActiveProcessorCount=3','-J-Duser.language=en','-J-Dfile.encoding=UTF-8','@'+out+'/args'],{cwd,maxBuffer:8e6})
 }catch(e){
   fs.writeFileSync(place+'/'+name+'.err',e.stderr)
   throw Error(key+' '+e.stderr.slice(0,190)+' '+e.stderr.trim().split('\n').at(-1))
 }
 const classes=Object.fromEntries(fs.readdirSync(out,{recursive:true}).filter(f=>f.endsWith('.class')).map(f=>[f.replaceAll('\\','/'),fs.readFileSync(out+'/'+f)]))
 fs.writeFileSync(out+'/input.jar',zipSync(classes))
 if(probe&&n>=14){
   await remap(v,out+'/input.jar',out+'/inter.jar','yarn','named','intermediary',input)
   if(fabric)fs.copyFileSync(out+'/inter.jar',out+'/out.jar')
   else await remap(v,out+'/inter.jar',out+'/out.jar',map,'intermediary',n===21?'mojang':'srg','inter.jar')
 }
 else if(!fabric&&n===21&&ns==='mojang')fs.copyFileSync(out+'/input.jar',out+'/out.jar')
 else await remap(v,out+'/input.jar',out+'/out.jar',map,ns,fabric?'intermediary':n===21?'mojang':'srg',input,...fabric?[api]:[])
 fs.writeFileSync(place+'/'+name+'.jar',fs.readFileSync(out+'/out.jar'))
 fs.writeFileSync(place+'/'+name+'.err','')
 console.log(key,name,'ok')
}
if(require.main===module){
 const args=process.argv.slice(2),probe=args.includes('--probe')
 const keys=Object.entries(targets).flatMap(([v,pin])=>Object.keys(pin.loaders)
    .filter(()=>probe||v!=='1.21.4')
    .map(loader=>loader+'-'+v))
 const selected=args.filter(s=>!s.startsWith('--'))
 mapPool(selected.length?selected:keys,2,k=>compile(k,probe))
}
module.exports={compile,read}
