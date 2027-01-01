// 1.14 binds renderers by Java class. Forge 28 has no Mixin service.
module.exports=function adapt(src,loader){
 const fabric=loader==='fabric'
 require('./render14.cjs')(src)
 for(const f in src)src[f]=src[f]
   .replaceAll('.isShiftKeyDown()', '.isSneaking()').replaceAll('.setShiftKeyDown(','.setSneaking(')
   .replaceAll('.keyShift.','.keySneak.')
   .replace(/\b(e|player|this)\.get([XYZ])\(\)/g,(_,what,axis)=>what+'.'+axis.toLowerCase())
   .replace('new FixedBiomeSourceSettings(w.getLevelData())','new FixedBiomeSourceSettings()')
 src['Effect.java']=src['Effect.java'].replace(/(?<!\.)get([XYZ])\(\)/g,(_,axis)=>'this.'+axis.toLowerCase())
 src['Terrain.java']=src['Terrain.java']
   .replace('new BiomeSource(new LinkedHashSet<>(choices)){',[
      'new FixedBiomeSource(new FixedBiomeSourceSettings().setBiome(choices.get(0))){',
      '    public Biome[] getBiomeBlock(int x,int z,int w,int h,boolean cache){',
      '        Biome[] result=new Biome[w*h];',
      '        for(int i=0;i<w*h;i++)result[i]=getBiome(x+i%w,z+i/w);',
      '        return result;',
      '    }'
   ].join('\n            '))
   .replace('getNoiseBiome(int x,int y,int z)','getBiome(int x,int z)').replace('plane(x*4.0/num(src,"scale"),z*4.0/num','plane(x*1.0/num(src,"scale"),z*1.0/num')
   .replace('buildSurfaceAndBedrock(WorldGenRegion region,','buildSurfaceAndBedrock(')
 src['ScriptInventory.java']=src['ScriptInventory.java'].replace('net.minecraft.nbt.StringTag.valueOf(','new net.minecraft.nbt.StringTag(')
 src['Items.java']=src['Items.java'].replace('if(!spec.get("occludes").getAsBoolean())settings.noOcclusion();','')
 const name=fabric?'FabricItems.java':'ForgeItems.java'
 const render=fabric?'net.fabricmc.fabric.api.client.render.EntityRendererRegistry.INSTANCE.register(':'net.minecraftforge.fml.client.registry.RenderingRegistry.registerEntityRenderingHandler('
 const factory=fabric?'(ctx,unused)':'ctx'
 src[name]=src[name].replace(/Items\.(mobs|effects)\.forEach\(\(id,type\)->.*?Visuals\..*;/g,(_,type)=>
   'if(!Items.'+type+'.isEmpty())'+render+(type==='mobs'?'Items.Actor':'Effect')+'.class,'+factory+'->new Visuals.Dispatch<>(ctx,'+(type==='effects')+'));')
 if(fabric){
   src['ProjectileMixin.java']=src['ProjectileMixin.java']
     .replace(',net.minecraft.world.entity.projectile.AbstractHurtingProjectile.class','')
     .replaceAll(',"method_7469(Lnet/minecraft/class_239;)V"','')
   src['FireballMixin.java']=src['ThrownMixin.java'].replaceAll('ThrownMixin','FireballMixin')
     .replaceAll('ThrowableProjectile','AbstractHurtingProjectile').replaceAll('class_1682;method_7492','class_1668;method_7469')
   src[name]=src[name]
    .replace(/net\.minecraft\.world\.InteractionResultHolder\.(fail|pass)\(player.getItemInHand\(hand\)\)/g,(_,action)=>'net.minecraft.world.InteractionResult.'+action.toUpperCase())
    .replace(/            Items.each\("blocks",\(id,spec\)->\{[^]*?            \}\);/,'')
    .replace(/Items.trades\(\(level,offer\)->net.fabricmc.fabric.api.object.builder.v1.trade[^]*?offers.add\(offer\)\)\);/,[
      'Items.trades((level,offer)->{',
      '    var pool=net.minecraft.world.entity.npc.VillagerTrades.TRADES.get(farmer);',
      '    var before=pool.get(level.intValue());var after=java.util.Arrays.copyOf(before,before.length+1);',
      '    after[before.length]=offer;pool.put(level.intValue(),after);',
      '});'
    ].join('\n        '))
   src['PlayerPoseMixin.java']=src['PlayerPoseMixin.java']
     .replace('FFFFF)V','FFFFFF)V').replace('float pitch,CallbackInfo','float pitch,float scale,CallbackInfo')
   return
 }
 for(const file of Object.keys(src))if(file.endsWith('Mixin.java'))delete src[file]
 // 28.x has native impact and detonation events. At Detonate, setting
 // cancel clears both the block and entity lists before damage is applied.
 src['ForgeItems.java']=src['ForgeItems.java']
   .replace('events.addListener(this::place);',[
    'events.addListener(this::place);',
    'events.addListener(this::blast);',
    'events.addListener(this::impact);'
   ].join('\n        '))
   .replace('    static class Client {',[
    '    private void impact(net.minecraftforge.event.entity.ProjectileImpactEvent event){',
    '        Runnable done=ScriptHooks.impact(event.getEntity(),event.getRayTraceResult());',
    '        if(done!=null)event.getEntity().getServer().tell(new net.minecraft.server.TickTask(event.getEntity().getServer().getTickCount(),done));',
    '    }',
    '    private void blast(net.minecraftforge.event.world.ExplosionEvent.Detonate event){',
    '        if(!(event.getWorld() instanceof net.minecraft.server.level.ServerLevel level))return;',
    '        Runnable done=ScriptHooks.explosion(level,event.getExplosion(),event.getAffectedBlocks());',
    '        if(done==ScriptHooks.CANCEL){event.getAffectedBlocks().clear();event.getAffectedEntities().clear();}',
    '        else if(done!=null)level.getServer().tell(new net.minecraft.server.TickTask(level.getServer().getTickCount(),done));',
    '    }',
    '    static class Client {'
   ].join('\n'))
 // Resolve the original sender, never trust the entity selected by /execute as.
 src['ScriptCommands.java']=src['ScriptCommands.java'].replace(/\(\(org.modlattice.items.mixin.SourceMixin\)\(Object\)(\w+)\).modlattice\$getSource\(\)/g,
   'net.minecraftforge.fml.common.ObfuscationReflectionHelper.getPrivateValue(net.minecraft.commands.CommandSourceStack.class,$1,"field_197041_c")')
}
