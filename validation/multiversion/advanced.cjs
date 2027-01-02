const {fixture}=require('./fixture.cjs')
const {root}=require('../../runtime-java/portable/prepare.cjs')
const fs=require('fs')
const checkWorld=process.argv.includes('--world')
const machine=process.argv.includes('--machine')
const storage=machine||process.argv.includes('--storage')
const machineScript=`// @modlattice common
import {blockEntities} from "@modlattice/core";
import {system,world} from "@minecraft/server";
system.runInterval(()=>{
    for(const p of world.getAllPlayers()){
        if(p.hasTag("ml_machine"))continue;
        const at={x:Math.floor(p.location.x)-1,y:215,z:Math.floor(p.location.z)+3};
        const b=p.dimension.getBlock(at);
        if(!b||b.typeId!=="mlsugar:block1")continue;
        const box=blockEntities.get(b);
        if(!box||box.size!==27)continue;
        const m=box.machine;
        if(!m||m.capacity!==60||m.inputSlot!==10||m.outputSlot!==16)continue;
        if(m.state==="starved"&&m.progress===0&&m.duration===20){
            m.setEnabled(false);
            if(m.addEnergy(90)===60&&m.addEnergy(1)===0)box.setData("phase","charged");
        }else if(m.state==="paused"&&m.energy===60&&!m.enabled&&box.getData("phase")==="charged"){
            m.setEnabled(true);
        }else if(m.progress>0&&m.state==="working"&&m.enabled){
            box.setData("phase","working");
        }else if(m.energy===20&&m.progress===0&&box.getData("phase")==="working"
            &&box.itemId(10)==="mlsugar:berry"&&box.itemCount(10)===1&&box.itemCount(16)===3&&box.itemId(16)==="minecraft:apple"){
            box.setData("phase","done");
            p.addTag("ml_storage");p.addTag("ml_machine");
        }
    }
},2);`
const onSpawn=checkWorld?[
 'world.afterEvents.playerSpawn.subscribe(e=>{',
 ' const p=e.player;',
 ' if(!p.isValid||java.getOnlinePlayer(p.name)?.id!==p.id)return;',
 ' const overworld=world.getDimension("overworld");',
 ' if(p.dimension.id!==overworld.id||overworld.heightRange.max!==256)return;',
 ' if(world.getDimension("mlsugar:isles").id!=="mlsugar:isles")return;',
 ' if(!java.getDimensions().some(d=>d.id==="mlsugar:dimension1"))return;',
 ' if(world.getTimeOfDay()<0||world.getDay()<0||!overworld.getPlayers().length)return;',
 ' const at={x:p.location.x,y:247,z:p.location.z};',
 ' if(!overworld.isChunkLoaded(at))return;',
 ' const b=overworld.getBlock(at);',
 ' if(!b||!b.isValid||!b.isAir)return;',
 ' overworld.setBlockType(at,"minecraft:red_wool");',
 ' const ok=b.typeId==="minecraft:red_wool"&&b.above()?.below()?.type.id===b.typeId;',
 ' b.setType("minecraft:air");',
 ' if(ok&&b.isAir){p.addTag("ml_world");p.addTag("ml_spawn");}',
 '});'
].join('\n'):'world.afterEvents.playerSpawn.subscribe(e=>{e.player.addTag("ml_spawn");});'
const server=[
 '// @modlattice java',
 'import {java} from "@modlattice/java";',
 'import {system,world,CustomCommandStatus,CommandPermissionLevel} from "@minecraft/server";',
 'java.registerMessage({id:"mlsugar:test",direction:"both",version:1,fields:{sequence:"integer"}});',
 onSpawn,
 'system.beforeEvents.startup.subscribe(e=>{',
 ' e.customCommandRegistry.registerCommand({name:"mlsugar:check",description:"Test",permissionLevel:CommandPermissionLevel.Any,cheatsRequired:false},origin=>{',
 '   system.run(()=>{for(const p of world.getAllPlayers())p.addTag("ml_command");});',
 '   return {status:CustomCommandStatus.Success};',
 ' });',
 '});',
 'java.afterEvents.messageReceive.subscribe(e=>{',
 ' if(e.id!=="mlsugar:test")return;',
 ' if(e.data.sequence===1){e.player.addTag("ml_key");java.sendToPlayer(e.player,e.id,{sequence:2});}',
 ' if(e.data.sequence===3&&e.player.hasTag("ml_key"))e.player.addTag("ml_reply");',
 '});'
].join('\n')
const client=[
 '// @modlattice java',
 'import {client} from "@modlattice/java";',
 'client.registerKeyBinding({id:"mlsugar:check",label:"ML Check",defaultKey:"key.keyboard.g"});',
 'client.afterEvents.keyInput.subscribe(k=>{',
 ' if(k.id==="mlsugar:check"&&k.pressed)client.sendToServer("mlsugar:test",{sequence:1});',
 '});',
 'client.afterEvents.messageReceive.subscribe(e=>{',
 ' if(e.id==="mlsugar:test"&&e.data.sequence===2)client.sendToServer(e.id,{sequence:3});',
 '});'
].join('\n')
async function main(){
 const {app,id,version,project}=await fixture(fs.mkdtempSync(root+'/advanced-'),true)
 console.log('PROJECT',project)
 try{
   if(storage){
     const path=(await app.api.catalog(id)).platforms.find(r=>r.kind==='block').path
     const doc=await app.api.readDocument(id,path)
     const raw=JSON.parse(doc.content)
     if(machine)raw['minecraft:block'].components['modlattice:machine']={
       ...require('../../dist-electron/application/blockComponents').newMachine(),
       title:'ML Press',interval:2,capacity:60,generation:0,
       recipes:[{input:'mlsugar:berry',take:2,output:'minecraft:apple',give:3,steps:20,cost:2}]}
     else raw['minecraft:block'].components['modlattice:storage']={rows:2,open:true}
     const saved=await app.api.saveDocument(id,path,JSON.stringify(raw),doc.hash)
     if(saved.status!=='saved')throw Error(JSON.stringify(saved))
     await app.api.createContent(id,{kind:'script',id:'boxes',name:'boxes',language:'ts',creationScope:'common',source:machine?machineScript:`// @modlattice common
import {blockEntities} from "@modlattice/core";
import {system,world} from "@minecraft/server";
system.runInterval(()=>{
    for(const p of world.getAllPlayers()){
        if(p.hasTag("ml_storage"))continue;
        const at={x:Math.floor(p.location.x)-1,y:215,z:Math.floor(p.location.z)+3};
        const b=p.dimension.getBlock(at);
        if(!b||b.typeId!=="mlsugar:block1")continue;
        const box=blockEntities.get(b);
        if(!box||box.size!==18||box.itemCount(0)!==3||box.itemId(0)!=="mlsugar:berry")continue;
        box.setData("name","test");
        box.swapSlots(0,17);
        const other=b.above();
        if(!other)continue;
        other.setType("mlsugar:block1");
        const second=blockEntities.get(other);
        if(!second||second.getData("name")!==undefined||second.itemCount(17)!==0)continue;
        second.setData("name",true);
        other.setType("minecraft:air");
        other.setType("mlsugar:block1");
        const fresh=blockEntities.get(other);
        if(!fresh||fresh.getData("name")!==undefined)continue;
        other.setType("minecraft:air");
        if(fresh&&box.itemCount(0)===0&&box.itemCount(17)===3&&blockEntities.get(b)?.getData("name")==="test")p.addTag("ml_storage");
    }
},3);`})
   }
   for(const [name,source] of Object.entries({client,server})){
     await app.api.createContent(id,{kind:'script',id:name,name,language:'ts',source})
   }
   await app.api.createContent(id,{kind:'dimension',name:'Isles',id:'mlsugar:isles',language:'js',creationScope:'java',generator:'islands'})
   for(const [mc,pin] of Object.entries(require('../../electron/application/javaTargets.json'))){
     if(!pin.scripts||checkWorld&&!pin.classic)continue
     const batch=await app.prepareItems(id,version,Object.keys(pin.loaders),mc)
     if(batch.issues.length)throw Error(JSON.stringify(batch.issues))
     for(const f of batch.files){
       const dir=root+'/loaders/'+f.target+'-'+mc
       fs.mkdirSync(dir,{recursive:true})
       fs.writeFileSync(dir+(machine?'/machine.jar':storage?'/storage.jar':checkWorld?'/world.jar':'/advanced.jar'),f.bytes)
       console.log(f.name,f.bytes.length)
     }
   }
 }finally{await app.dispose()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
