const fs=require('node:fs')
const read=f=>fs.readFileSync(__dirname+'/'+f+'.java','utf8')
function hooks(src,fabric,srg){
 const pick=(moj,inter,forge)=>fabric?inter:srg?forge:moj
 src['ExplosionMixin.java']=read('ExplosionMixin')
   .replaceAll('LEVEL_FIELD',pick('level','field_9187','f_46012_'))
   .replace('EXPLODE_METHOD',pick('explode','method_8348','m_46061_')+'()V')
   .replaceAll('FINISH_METHOD',pick('finalizeExplosion','method_8350','m_46075_')+'(Z)V')
 src['ScriptHooks.java']=src['ScriptHooks.java']
   .replaceAll('ServerExplosion blast','ServerLevel world,Explosion blast')
   .replaceAll('blast.level()','world').replace('new Blast(blast)','new Blast(world,blast)')
   .replace('blast.getBlockInteraction()!=Explosion.BlockInteraction.KEEP','blast.interactsWithBlocks()')
 src['PlayerPoseMixin.java']=src['PlayerPoseMixin.java'].replace('POSE_METHOD',pick('setupAnim(Lnet/minecraft/world/entity/LivingEntity;FFFFF)V',
   'method_17087(Lnet/minecraft/class_1309;FFFFF)V','m_6973_(Lnet/minecraft/world/entity/LivingEntity;FFFFF)V'))
 if(srg)src['ProjectileMixin.java']=src['ProjectileMixin.java'].replaceAll('onHit(','m_6532_(')
}
function controls(src){
 src['ControlInput.java']=read('ControlInput')
 src['ClientScripts.java']=src['ClientScripts.java'].replace('int tick;','int tick,lastKeys=-1;')
   .replace('for(var entry:bindings.entrySet()){',[
    'if(send!=null){',
    '    var k=mc.options;',
    '    int bits=playing?(k.keyJump.isDown()?1:0)|(k.keyShift.isDown()?2:0)|(k.keyLeft.isDown()?4:0)|',
    '        (k.keyRight.isDown()?8:0)|(k.keyUp.isDown()?16:0)|(k.keyDown.isDown()?32:0):0;',
    '    if(bits!=s.lastKeys||s.tick%100==0){',
    '        send.accept(new ScriptNetwork.Wire(new ScriptProtocol.Packet("modlattice_items","input",1,String.valueOf((char)(32+bits)))));',
    '        s.lastKeys=bits;',
    '    }',
    '}',
    'for(var entry:bindings.entrySet()){'].join('\n        '))
 src['ScriptNetwork.java']=src['ScriptNetwork.java'].replace('if(!active(p)||!server.incoming','if(!active(p)||ControlInput.receive(p,wire.packet)||!server.incoming')
 src['Scripts.java']=src['Scripts.java'].replace('net.minecraft.world.entity.player.Input','ControlInput').replace('p.getLastClientInput()','ControlInput.get(p)')
 src['ScriptObjects.java']=src['ScriptObjects.java'].replaceAll('((ServerPlayer)e).getLastClientInput()','ControlInput.get((ServerPlayer)e)')
}
module.exports=function modern(src,loader,v){
 const old=v!=='1.21.1'
 require('./render.cjs')(src,old)
 hooks(src,loader==='fabric',old&&loader!=='fabric')
 controls(src)
 src['Items.java']=src['Items.java']
   .replace(/\.setId\(ResourceKey\.create\(Registries\.\w+,\w+\)\)/g,'')
   .replace('.useBlockDescriptionPrefix()','')
   .replace(/\.build\(ResourceKey\.create\(Registries.ENTITY_TYPE,(\w+)\)\)/g,'.build($1.toString())')
   .replace('new SpawnEggItem(entityType(id,spec),','new SpawnEggItem(entityType(id,spec),0x2c7568,0xbfea55,')
   .replace(/, Consumables.defaultFood.*\.build\(\)\);/,');')
   .replace(/^import .*Consumables;\n/gm,'')
   .replace('final List<java.util.function.Consumer','int useTicks=32;\n        @Override public int getUseDuration(ItemStack s'+(old?'':',LivingEntity e')+'){return useTicks;}\n        final List<java.util.function.Consumer')
   .replace('super(properties);','super(properties);\n            if(spec.has("food"))useTicks=Math.max(1,Math.round(20*spec.getAsJsonObject("food").get("seconds").getAsFloat()));')
   .replaceAll('Registries.ITEM.getValue(','Registries.ITEM.get(')
 src['ScriptObjects.java']=src['ScriptObjects.java']
   .replace('setSelectedHotbarSlot(i)','selected=i').replace('ClientboundSetHeldSlotPacket','ClientboundSetCarriedItemPacket')
   .replace('AbstractBoat','Boat').replace('Set.of(),yaw,pitch,true','Set.of(),yaw,pitch')
   .replace('hurtServer((ServerLevel)e.level(),source','hurt(source').replace('kill((ServerLevel)e.level())','kill()')
   .replaceAll('PARTICLE_TYPE.getValue(','PARTICLE_TYPE.get(').replace('sendParticles(player,type,false,false,','sendParticles(player,type,false,')
   .replaceAll('getMinY()','getMinBuildHeight()').replaceAll('getMaxY()','getMaxBuildHeight()')
   .replace('create(level,EntitySpawnReason.EVENT)','create(level)')
   .replaceAll('MOB_EFFECT.get(id(a[0]))',old?'MOB_EFFECT.getOptional(id(a[0]))':'MOB_EFFECT.getHolder(id(a[0]))')
 src['ScriptCommands.java']=src['ScriptCommands.java'].replace('p.commandSource()','p')
 src['Effect.java']=src['Effect.java'].replace('hurtServer(ServerLevel l,DamageSource','hurt(DamageSource')
 for(const name of ['ScriptProtocol.java','ScriptValues.java'])src[name]=src[name]
   .replace('import com.google.gson.Strictness;','').replace('r.setStrictness(Strictness.STRICT)','r.setLenient(false)')
 src['Terrain.java']=src['Terrain.java'].replace('ChunkAccess chunk){}','ChunkAccess chunk,net.minecraft.world.level.levelgen.GenerationStep.Carving step){}')
   .replace(',ResourceKey<Level> dimension','').replace('chunk,templates,dimension','chunk,templates')
 if(loader==='fabric')src['FabricItems.java']=src['FabricItems.java']
   .replace('?net.minecraft.world.InteractionResult.FAIL:net.minecraft.world.InteractionResult.PASS);',
     '?net.minecraft.world.InteractionResultHolder.fail(player.getItemInHand(hand)):net.minecraft.world.InteractionResultHolder.pass(player.getItemInHand(hand)));')
 if(old)require('./v20.cjs')(src,loader)
 const minor=Number(v.split('.')[1])
 if(minor<=18)src['ExplosionMixin.java']=src['ExplosionMixin.java'].replace('Lit/unimi/dsi/fastutil/objects/ObjectArrayList;addAll','Ljava/util/List;addAll')
 if(minor<=19)require('./v19.cjs')(src,loader)
 if(minor<=18)require('./v18.cjs')(src,loader)
 if(minor<=17)require('./v17.cjs')(src,loader)
 if(minor<=16)require('./v16.cjs')(src,loader,minor)
 if(minor<=15)require('./v15.cjs')(src,loader)
 if(minor<=14)require('./v14.cjs')(src,loader)
 require('./storage.cjs')(src,minor)
 return src
}
