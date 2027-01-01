// 1.16 predates height ranges, world command source comparisons and split title packets.
module.exports=function adapt(src,loader,minor){
 const fabric=loader==='fabric'
 for(const f in src)src[f]=src[f]
   .replaceAll('.getInventory()','.inventory').replaceAll('.getAbilities()','.abilities')
   .replaceAll('.isRemoved()','.removed').replaceAll('discard()','remove()')
   .replaceAll('.getXRot()','.xRot').replaceAll('.getYRot()','.yRot')
   .replaceAll('e.setXRot(pitch)','e.xRot=pitch').replaceAll('e.setYRot(yaw)','e.yRot=yaw')
   .replace(/ItemStack\.isSameItemSameTags\((\w+),(\w+)\)/g,'(ItemStack.isSame($1,$2)&&ItemStack.tagMatches($1,$2))')
   .replaceAll('level.getMinBuildHeight()','0')
   .replaceAll('m_6973_','func_225597_a_').replaceAll('m_46061_','func_77278_a')
   .replaceAll('m_46075_','func_77279_a').replaceAll('f_46012_','field_77287_j')
   .replaceAll('m_6532_','func_70227_a')
 if(!fabric){
   src['ProjectileMixin.java']=src['ProjectileMixin.java'].replaceAll('Lnet/minecraft/world/phys/HitResult;', 'Lnet/minecraft/util/math/RayTraceResult;')
   src['PlayerPoseMixin.java']=src['PlayerPoseMixin.java'].replace('Lnet/minecraft/world/entity/LivingEntity;', 'Lnet/minecraft/entity/LivingEntity;')
 }
 src['ScriptObjects.java']=src['ScriptObjects.java']
   .replace('delta.horizontalDistance()','Math.hypot(delta.x,delta.z)')
   .replace('e.getEyePosition()','e.getEyePosition(1f)')
   .replace('e.getOnPos()','new BlockPos(e.getX(),e.getY()-.2,e.getZ())')
   .replace('DamageSource.FREEZE','DamageSource.GENERIC')
   .replaceAll('ClientboundSetSubtitleTextPacket(','ClientboundSetTitlesPacket(ClientboundSetTitlesPacket.Type.SUBTITLE,')
   .replaceAll('ClientboundSetTitleTextPacket(','ClientboundSetTitlesPacket(ClientboundSetTitlesPacket.Type.TITLE,')
   .replaceAll('ClientboundSetTitlesAnimationPacket(','ClientboundSetTitlesPacket(')
   .replace('ExperienceOrb.award(level,vector(a[0]),integer(a[1],1,100000));',
     'var pos=vector(a[0]);int amount=integer(a[1],1,100000);while(amount>0){int value=ExperienceOrb.getExperienceValue(amount);amount-=value;level.addFreshEntity(new ExperienceOrb(level,pos.x,pos.y,pos.z,value));}')
 src['ScriptState.java']=src['ScriptState.java']
   .replace('final JsonObject groups;', 'JsonObject groups;')
   .replace('private ScriptState(JsonObject groups){this.groups=groups;}',
      'private ScriptState(JsonObject groups){super("modlattice_item");this.groups=groups;}\n'+
      '    private ScriptState(String key){super(key);groups=new JsonObject();}\n'+
      '    @Override public void load(CompoundTag tag){groups=new JsonParser().parse(new String(tag.getByteArray("properties"),java.nio.charset.StandardCharsets.UTF_8)).getAsJsonObject();}')
   .replace(/\.computeIfAbsent\(tag->.*,"modlattice_"\+ns\)/,'.computeIfAbsent(()->new ScriptState("modlattice_"+ns),"modlattice_"+ns)')
 src['SourceMixin.java']=[
   'package org.modlattice.items.mixin;',
   'import net.minecraft.commands.*;',
   '@org.spongepowered.asm.mixin.Mixin(CommandSourceStack.class)',
   'public interface SourceMixin {',
   '    @org.spongepowered.asm.mixin.gen.Accessor(value="'+(fabric?'field_9819':'field_197041_c')+'",remap=false)',
   '    CommandSource modlattice$getSource();',
   '}'
 ].join('\n')
 src['ScriptCommands.java']=src['ScriptCommands.java'].replace(/(\w+)\.withSource\((.*?)\)==\1/g,
    '((org.modlattice.items.mixin.SourceMixin)(Object)$1).modlattice$getSource()==$2')
 src['FormScreen.java']=src['FormScreen.java'].replaceAll('addRenderableWidget(','addButton(')
   .replace('drawString(g,font,line,','font.drawShadow(g,line,')
 src['Items.java']=src['Items.java']
   .replace('material.Material.STONE)','material.Material.STONE,spec.has("mapColor")?mapColor(spec.get("mapColor").getAsInt()):MaterialColor.STONE)')
   .replace(/ *if\(spec.has\("mapColor"\)\)settings.color.+\n/,'\n')
 src['Terrain.java']=src['Terrain.java']
   .replace('CompletableFuture<ChunkAccess> fillFromNoise(java.util.concurrent.Executor executor,','void fillFromNoise(LevelAccessor region,')
   .replace('return CompletableFuture.completedFuture(chunk);','')
   .replaceAll(',LevelHeightAccessor level','').replace('new NoiseColumn(min,blocks)','new NoiseColumn(blocks)')
   .replace('@Override public int getMinY()','public int getMinY()')
 require('./render16.cjs')(src)
 if(fabric){
   src['FabricItems.java']=src['FabricItems.java']
     .replace(/.*ServerEntityEvents.ENTITY_UNLOAD.*\n/,'')
     .replaceAll('client.rendering.v1.EntityRendererRegistry.register(type,Visuals.','client.rendereregistry.v1.EntityRendererRegistry.INSTANCE.register(type,(mgr,ctx)->Visuals.')
     .replace(/(Visuals\.(?:renderer|effect)\(id\))\)\);/g,'$1.apply(mgr)));')
 }
 if(fabric||minor<=15){
   src['Scripts.java']=src['Scripts.java'].replace('static void unloaded(','public static void unloaded(')
   src['UnloadMixin.java']=[
      'package org.modlattice.items.mixin;',
      'import net.minecraft.world.entity.Entity;',
      '@org.spongepowered.asm.mixin.Mixin(Entity.class)',
      'abstract class UnloadMixin {',
      ' @org.spongepowered.asm.mixin.injection.Inject(method="method_5650()V",at=@org.spongepowered.asm.mixin.injection.At("HEAD"),require=1,remap=false)',
      ' private void modlattice$remove(org.spongepowered.asm.mixin.injection.callback.CallbackInfo ci){',
      '    Entity e=(Entity)(Object)this;',
      '    if(!e.level.isClientSide&&!e.removed)org.modlattice.items.Scripts.unloaded(e);',
      ' }',
      '}'
   ].join('\n')
 }
 if(!fabric)src['ForgeItems.java']=src['ForgeItems.java']
   .replaceAll('net.minecraftforge.fmllegacy.','net.minecraftforge.fml.')
   .replace('net.minecraftforge.fmlserverevents.', 'net.minecraftforge.fml.event.server.')
   .replace('net.minecraftforge.fmlclient.registry.','net.minecraftforge.fml.client.registry.')
   .replace('net.minecraftforge.client.event.EntityRenderersEvent.RegisterRenderers','net.minecraftforge.fml.event.lifecycle.FMLClientSetupEvent')
   .replaceAll('e.registerEntityRenderer(type,','net.minecraftforge.fml.client.registry.RenderingRegistry.registerEntityRenderingHandler(type,')
   .replace(/(Visuals\.(?:renderer|effect)\(id\))\)\);/g,'$1::apply));')
}
