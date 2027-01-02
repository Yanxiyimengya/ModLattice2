// Isolated flat world. --launch uses the editor's normal verified GDK run/stop pipeline.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {unzipSync}=require('fflate')
const {nativeWorkspace}=require('../../dist-electron/workspace')
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const source=`import {world,system,ItemStack} from "@minecraft/server";
import {blockEntities} from "@modlattice/core";
function check(ok,name){
    if(!ok)throw Error(name);
    console.warn("[MLBOX] PASS "+name);
}
world.afterEvents.playerSpawn.subscribe(({player})=>system.runTimeout(()=>{
  try{
    const d=player.dimension;
    const saved=world.getDynamicProperty("mlstore:point");
    const p=saved||{x:Math.floor(player.location.x)+2,y:Math.floor(player.location.y),z:Math.floor(player.location.z)};
    const a=d.getBlock(p),b=a.above();
    if(saved){
      const box=blockEntities.get(a);
      check(box&&box.getData("name")==="储物"&&box.itemCount(17)===3&&box.itemId(17)==="minecraft:apple","reload");
      a.setType("minecraft:air");
      system.runTimeout(()=>{
        const drops=d.getEntities({type:"minecraft:item",location:a.center(),maxDistance:5});
        const stacks=drops.map(e=>e.getComponent("minecraft:item").itemStack).filter(s=>s.nameTag==="ML");
        check(stacks.length===1&&stacks[0].amount===3,"drop");
        console.warn("[MLBOX] COMPLETE reload");
      },25);
      return;
    }
    a.setType("mlstore:box");
    b.setType("mlstore:box");
    const x=blockEntities.get(a),y=blockEntities.get(b);
    check(x.size===18&&y.size===18,"size");
    x.setData("name","储物");
    y.setData("name",12);
    check(blockEntities.get(a).getData("name")==="储物"&&y.getData("name")===12,"instances");
    const e=d.getEntities({location:a.center(),maxDistance:0.4}).find(e=>e.typeId.endsWith(":box_2"));
    const inv=e.getComponent("minecraft:inventory").container;
    const stack=new ItemStack("minecraft:apple",3);
    stack.nameTag="ML";
    inv.setItem(0,stack);
    x.swapSlots(0,17);
    check(x.itemCount(0)===0&&x.itemCount(17)===3&&x.itemId(17)==="minecraft:apple"&&inv.getItem(17).nameTag==="ML","slots");
    b.setType("minecraft:air");
    system.runTimeout(()=>{
      try{
        let detached=false;
        try{y.setData("name",3);}catch{detached=true;}
        check(detached,"detached");
        b.setType("mlstore:box");
        check(blockEntities.get(b).getData("name")===undefined,"replacement");
        world.setDynamicProperty("mlstore:point",p);
        console.warn("[MLBOX] COMPLETE initial");
      }catch(err){console.warn("[MLBOX] FAILED "+err);}
    },30);
  }catch(err){console.warn("[MLBOX] FAILED "+err+" "+err.stack);}
},40));`
// For an interactive client run, aim at one box and give the test player a
// named stack. Only the real interaction and form handlers can transfer it.
const formSource=`import {world,system,ItemStack} from "@minecraft/server";
import {blockEntities} from "@modlattice/core";
world.afterEvents.playerSpawn.subscribe(({player})=>system.runTimeout(()=>{
    const d=player.dimension,p=player.location;
    const b=d.getBlock({x:Math.floor(p.x),y:Math.floor(p.y)+1,z:Math.floor(p.z)+3});
    const bag=player.getComponent("minecraft:inventory").container;
    let slot=0;
    while(slot<9&&bag.getItem(slot))slot++;
    if(slot===9)throw Error("Expected an empty test hotbar slot");
    const stack=new ItemStack("minecraft:apple",3);
    stack.nameTag="ML Storage";
    bag.setItem(slot,stack);
    player.selectedSlotIndex=slot;
    b.setType("mlstore:box");
    const box=blockEntities.get(b);
    // Align the crosshair at eye height, independent of initial spawn yaw.
    player.teleport({x:b.x+0.5,y:p.y,z:b.z-2.5},{rotation:{x:0,y:0}});
    let seen=false;
    const timer=system.runInterval(()=>{
        if(!seen){
            if(box.itemId(0)==="minecraft:apple"&&box.itemCount(0)===3&&!bag.getItem(slot)){
                console.warn("[MLBOX] PASS deposit");
                seen=true;
            }
        }else if(box.itemCount(0)===0){
            let n=0;
            for(let i=0;i<bag.size;i++){
                const item=bag.getItem(i);
                if(item?.typeId==="minecraft:apple"&&item.nameTag==="ML Storage")n+=item.amount;
            }
            if(n!==3)throw Error("Wrong returned stack");
            system.clearRun(timer);
            console.warn("[MLBOX] PASS withdraw");
            console.warn("[MLBOX] COMPLETE form");
        }
    },1);
},60));`
async function main(){
 const form=process.argv.includes('--form')
 const machine=process.argv.includes('--machine')?require('./machine-probe.cjs'):null
 const key=machine?'modlattice:machine':'modlattice:storage'
 const folder=fs.mkdtempSync(path.resolve(__dirname,machine?'../.output/bedrock-machine-':'../.output/bedrock-storage-'))
 console.log('PROJECT',folder)
 const app=nativeWorkspace(folder,new Set([folder]),new Set(),()=>{})
 const {api}=app,version='1.26.70'
 try{
   const {id}=await api.createProject(folder,{kind:'ice',name:'Storage',type:'附加包',namespace:'mlstore',version,defaultScope:'common'})
   const file=await api.createContent(id,{kind:'block',name:'Storage',id:'mlstore:box',language:'ts',creationScope:'common'})
   const doc=await api.readDocument(id,file)
   const raw=JSON.parse(doc.content)
   raw['minecraft:block'].components[key]=machine?machine.config(form||process.argv.includes('--example')):{rows:2,open:true}
   assert.equal((await api.saveDocument(id,file,JSON.stringify(raw),doc.hash)).status,'saved')
   const pack=async name=>{
     const batch=await app.prepareItems(id,version,['bedrock'])
     assert.deepEqual(batch.issues,[])
     const bytes=batch.files[0].bytes
     fs.writeFileSync(path.join(folder,name+'.mcaddon'),bytes)
     const addon=unzipSync(bytes)
     const bp=unzipSync(addon[Object.keys(addon).find(k=>k.includes('BP'))])
     const get=k=>Buffer.from(bp[k]).toString()
     assert(bp['scripts/__ml_storage.js'])
     assert(!get(file.replace(/^BP\//,'')).includes(key))
     assert(get('scripts/main.js').includes('__ml_storage.js'))
     assert(!Object.keys(bp).filter(p=>p.endsWith('.js')).some(p=>get(p).includes('@modlattice/core')))
     assert.equal(JSON.parse(get('manifest.json')).modules.filter(m=>m.type==='script').length,1)
     assert((await api.readDocument(id,file)).content.includes(key))
     console.log('PACK',name,Object.keys(bp))
   }
   await pack('Storage')
   if(process.argv.includes('--example')){
     const example=fs.readFileSync(machine?'docs/machines.md':'docs/block-storage.md','utf8').split('```ts')[1].split('```')[0].trim()
     await api.createContent(id,{kind:'script',id:'main',name:'main',language:'ts',source:example,creationScope:'common'})
     await pack('Example')
     for(const [mc,pin] of Object.entries(require('../../electron/application/javaTargets.json'))){
       const batch=await app.prepareItems(id,version,Object.keys(pin.loaders),mc)
       assert.deepEqual(batch.issues,[])
       assert.equal(batch.files.length,Object.keys(pin.loaders).length)
       console.log('Example',mc,batch.files.length)
     }
     return
   }
   const test=machine?(form?machine.form(formSource):machine.script):form?formSource:source
   await api.createContent(id,{kind:'script',id:'main',name:'main',language:'js',source:test,creationScope:'bedrock'})
   await pack('Probe')
   if(!process.argv.includes('--launch'))return
   const request=q=>api.runtime(id,q)
   const current=(await request({type:'inspect'})).targets.find(t=>!t.id.startsWith('java:')&&t.capabilities.launch==='direct')
   if(!current)throw Error('No available GDK target')
   const target=current.id
   await request({type:'configure',target,version:current.version,settings:{world:'new',method:'load',dependencies:[]}})
   const dir=path.join(process.env.APPDATA,'Minecraft Bedrock','logs')
   for(const pass of form?['form']:['initial','reload']){
     const start=Date.now()
     const {state}=await request({type:'run',target,inputs:[]})
     console.log('START',pass,state.phase,state.issue)
     assert.equal(state.phase,'complete')
     const logs=()=>fs.readdirSync(dir).map(f=>path.join(dir,f)).filter(f=>fs.statSync(f).mtimeMs>=start&&f.endsWith('.txt'))
       .map(f=>fs.readFileSync(f,'utf8')).join('\n')
     try{
       // GDK can buffer the entire content log until the game closes.
       for(let i=0;i<(form?120:machine?50:34);i++){
         await delay(2000)
         if(form&&fs.existsSync(path.join(folder,'finish-form')))break
         if(/\[MLBOX\] (COMPLETE|FAILED)/.test(logs()))break
       }
     }finally{
       if((await request({type:'current'})).state.canExit)await request({type:'stop',run:state.id})
     }
     await delay(5000)
     const log=logs()
     fs.writeFileSync(path.join(folder,pass+'.log'),log)
     console.log(log.split('\n').filter(s=>s.includes('[MLBOX]')).join('\n'))
     assert(log.includes('[MLBOX] COMPLETE '+pass)&&!log.includes('[MLBOX] FAILED')&&!/\[error\]/i.test(log),log.slice(-1500))
   }
 }finally{await app.dispose()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
