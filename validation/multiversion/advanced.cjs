const {fixture}=require('./fixture.cjs')
const {root}=require('../../runtime-java/portable/prepare.cjs')
const fs=require('fs')
const checkWorld=process.argv.includes('--world')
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
       fs.writeFileSync(dir+(checkWorld?'/world.jar':'/advanced.jar'),f.bytes)
       console.log(f.name,f.bytes.length)
     }
   }
 }finally{await app.dispose()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
