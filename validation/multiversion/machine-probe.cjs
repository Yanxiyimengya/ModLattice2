const {newMachine}=require('../../dist-electron/application/blockComponents')
exports.config=form=>({...newMachine(),title:'ML Press',interval:2,capacity:100,generation:form?3:0,
  recipes:[{input:'minecraft:apple',take:3,output:'minecraft:gold_ingot',give:2,steps:20,cost:3}]})
exports.form=base=>base.replace('const box=blockEntities.get(b);','const box=blockEntities.get(b);let produced=false;')
  .replaceAll('itemId(0)','itemId(10)').replace('itemCount(0)===3','itemCount(10)===3')
  .replace('}else if(box.itemCount(0)===0){',`}else if(!produced&&box.itemCount(10)===0&&box.itemCount(16)===2){
            console.warn("[MLBOX] PASS process");
            produced=true;
        }else if(produced&&box.itemCount(16)===0){`)
  .replace('item?.typeId==="minecraft:apple"&&item.nameTag==="ML Storage"','item?.typeId==="minecraft:gold_ingot"')
  .replace('if(n!==3)','if(n!==2)')
exports.script=`import {world,system,ItemStack} from "@minecraft/server";
import {blockEntities} from "@modlattice/core";
function check(ok,name){
  if(!ok)throw Error(name);
  console.warn("[MLBOX] PASS "+name);
}
const wait=n=>new Promise(resolve=>system.runTimeout(resolve,n));
world.afterEvents.playerSpawn.subscribe(({player})=>system.runTimeout(async()=>{
  try{
    const d=player.dimension,saved=world.getDynamicProperty("mlstore:point");
    const p=saved||{x:Math.floor(player.location.x)+2,y:Math.floor(player.location.y),z:Math.floor(player.location.z)};
    const a=d.getBlock(p);
    if(!saved)a.setType("mlstore:box");
    const box=blockEntities.get(a),m=box.machine;
    if(saved){
      check(!m.enabled&&m.state==="paused"&&m.progress===box.getData("steps")&&m.energy===100-3*m.progress&&m.duration===20,"reload");
      m.setEnabled(true);
      await wait(50);
      check(m.state==="idle"&&m.energy===40&&m.progress===0,"resume");
      check(box.itemCount(10)===0&&box.itemId(16)==="minecraft:gold_ingot"&&box.itemCount(16)===2,"product");
      a.setType("minecraft:air");
      await wait(25);
      let detached=false;
      try{m.addEnergy(1);}catch{detached=true;}
      check(detached,"detached");
      console.warn("[MLBOX] COMPLETE reload");
      return;
    }
    check(box.size===27&&m.inputSlot===10&&m.outputSlot===16&&m.capacity===100,"slots");
    const e=d.getEntities({location:a.center(),maxDistance:0.4}).find(e=>e.typeId.endsWith(":box_3"));
    const inv=e.getComponent("minecraft:inventory").container;
    inv.setItem(10,new ItemStack("minecraft:apple",3));
    inv.setItem(16,new ItemStack("minecraft:dirt",1));
    await wait(5);
    check(m.state==="blocked"&&m.progress===0&&box.itemCount(10)===3,"blocked");
    inv.setItem(16);
    await wait(5);
    check(m.state==="starved"&&m.energy===0&&box.itemCount(10)===3,"starved");
    check(m.addEnergy(123)===100&&m.addEnergy(1)===0,"capacity");
    await wait(13);
    check(m.state==="working"&&m.duration===20&&m.progress>=6&&m.progress<=7&&m.energy===100-3*m.progress,"ticks");
    m.setEnabled(false);
    box.setData("steps",m.progress);
    await wait(10);
    check(m.progress===box.getData("steps")&&m.state==="paused"&&!m.enabled,"paused");
    world.setDynamicProperty("mlstore:point",p);
    console.warn("[MLBOX] COMPLETE initial");
  }catch(err){console.warn("[MLBOX] FAILED "+err+" "+err.stack);}
},60));`
