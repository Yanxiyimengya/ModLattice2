// Last Java 17 family using Forge's generic registry events and the pre-1.19 text API.
module.exports=function adapt(src,loader){
 for(const k of Object.keys(src)){
   src[k]=src[k]
    .replaceAll('Component.literal(','new net.minecraft.network.chat.TextComponent(')
    .replaceAll('Component.translatable(','new net.minecraft.network.chat.TranslatableComponent(')
    .replaceAll('Component.empty()','new net.minecraft.network.chat.TextComponent("")')
    .replaceAll('net.minecraft.network.chat.new net.minecraft','new net.minecraft')
    .replaceAll(/\.sendSystemMessage\((text\(a\[0\]\)|message)\)/g,'.sendMessage($1,net.minecraft.Util.NIL_UUID)')
 }
 src['ScriptState.java']=src['ScriptState.java'].replace('import net.minecraft.core.HolderLookup;','')
 src['Scripts.java']=src['Scripts.java'].replace('.broadcastSystemMessage(text(a[0]),false)','.broadcastMessage(text(a[0]),net.minecraft.network.chat.ChatType.SYSTEM,net.minecraft.Util.NIL_UUID)')
 src['ScriptCommands.java']=src['ScriptCommands.java'].replace('var p=s.getPlayer();','var p=s.getEntity() instanceof net.minecraft.server.level.ServerPlayer player?player:null;')
 src['ScriptObjects.java']=src['ScriptObjects.java'].replace(',pitch,l.random.nextLong()',',pitch')
 src['FormScreen.java']=src['FormScreen.java'].replace('rebuildWidgets();','init(minecraft,width,height);')
 src['Terrain.java']=src['Terrain.java']
   .replace('import net.minecraft.world.level.levelgen.structure.templatesystem.StructureTemplateManager;','import net.minecraft.world.level.levelgen.structure.templatesystem.StructureManager;')
   .replaceAll('StructureManager manager','StructureFeatureManager manager').replaceAll('StructureManager structures','StructureFeatureManager structures')
   .replaceAll('StructureTemplateManager templates','StructureManager templates')
   .replaceAll(/,RandomState (random|state)/g,'').replace('registry,state,manager,chunk','registry,manager,chunk')
   .replace('super(sets,Optional.empty(),biomes,b->decorate?b.value().getGenerationSettings():BiomeGenerationSettings.EMPTY);','super(sets,Optional.empty(),biomes);')
   .replace('static final class ClimateBands extends BiomeSource {',[
      '@Override public Terrain withSeed(long seed){return this;}',
      '@Override public Climate.Sampler climateSampler(){return Climate.empty();}',
      'static final class ClimateBands extends BiomeSource {',
      '    @Override public ClimateBands withSeed(long seed){return this;}'
   ].join('\n    '))
 src['Visuals.java']=src['Visuals.java']
   .replace('Motion current;','Motion current;\n        List<PartPose> base;')
   .replace('parts.forEach(ModelPart::resetPose);','if(base==null)base=parts.stream().map(ModelPart::storePose).toList();\n            for(int i=0;i<parts.size();i++)parts.get(i).loadPose(base.get(i));')
   .replace(/ +p\.xScale\*=.*;/,'')
   .replace('RenderType.entityTranslucentEmissive','RenderType.entityTranslucent')
 if(loader==='fabric'){
   src['FabricItems.java']=src['FabricItems.java'].replace(/^.*\.ServerLivingEntityEvents\..*\n/gm,'')
   src['Scripts.java']=src['Scripts.java'].replace('static void death(','public static void death(')
   src['DamageMixin.java']=src['DamageMixin.java'].replace('abstract class DamageMixin {',[
    'abstract class DamageMixin {',
    '    @Inject(method="method_5643(Lnet/minecraft/class_1282;F)Z",at=@At("HEAD"),cancellable=true,require=1,remap=false)',
    '    private void modlattice$incoming(DamageSource source,float amount,CallbackInfoReturnable<Boolean> ci){',
    '        if(Scripts.hurt((LivingEntity)(Object)this,source,amount,true))ci.setReturnValue(false);',
    '    }',
    '    @Inject(method="method_6078(Lnet/minecraft/class_1282;)V",at=@At("HEAD"),require=1,remap=false)',
    '    private void modlattice$death(DamageSource source,org.spongepowered.asm.mixin.injection.callback.CallbackInfo ci){',
    '        Scripts.death((LivingEntity)(Object)this,source);',
    '    }'].join('\n'))
 }else{
   src['ForgeItems.java']=src['ForgeItems.java']
    .replace('import net.minecraftforge.registries.RegisterEvent;', 'import net.minecraftforge.event.RegistryEvent;\nimport net.minecraft.world.entity.EntityType;\nimport net.minecraft.world.level.block.Block;\nimport net.minecraft.world.item.Item;\nimport net.minecraft.core.particles.ParticleType;')
    .replaceAll('net.minecraftforge.event.level.BlockEvent','net.minecraftforge.event.world.BlockEvent')
    .replaceAll('EntityJoinLevelEvent','EntityJoinWorldEvent').replaceAll('EntityLeaveLevelEvent','EntityLeaveWorldEvent')
    .replaceAll('Scripts.hurt(event.getEntity()','Scripts.hurt(event.getEntityLiving()')
    .replace('Scripts.death(event.getEntity()','Scripts.death(event.getEntityLiving()')
    .replace('Scripts.tick(event.getServer())','Scripts.tick(net.minecraftforge.server.ServerLifecycleHooks.getCurrentServer())')
    .replaceAll('.consumerMainThread((wire,supplier)->{','.consumer((wire,supplier)->{')
    .replaceAll('var ctx=supplier.get();','var ctx=supplier.get();ctx.enqueueWork(()->{')
    .replaceAll('}).add();','});ctx.setPacketHandled(true);}).add();')
    .replace('context.getModEventBus().addListener(this::register);',[
       'var bus=context.getModEventBus();',
       'bus.addGenericListener(Block.class,this::blocks);',
       'bus.addGenericListener(net.minecraft.world.level.block.entity.BlockEntityType.class,this::boxes);',
       'bus.addGenericListener(Item.class,this::items);',
       'bus.addGenericListener(EntityType.class,this::entities);',
       'bus.addGenericListener(ParticleType.class,this::particles);',
       'bus.addListener(this::setup);'
    ].join('\n        '))
    .replace(/private void register\(RegisterEvent event\) \{[^]*?    private void attributes/,[
       'private void load(){',
       '    if(loaded)return;',
       '    loaded=true;',
       '    for(var mod:ModList.get().getMods())Items.load(mod.getModId(),mod.getOwningFile().getFile().findResource(Items.FILE));',
       '}',
       'private void boxes(RegistryEvent.Register<net.minecraft.world.level.block.entity.BlockEntityType<?>> e){load();StorageBlock.register((k,v)->e.getRegistry().register(v.setRegistryName(k)));}',
       'private void blocks(RegistryEvent.Register<Block> e){load();Items.blocks((k,v)->e.getRegistry().register(v.setRegistryName(k)));}',
       'private void items(RegistryEvent.Register<Item> e){load();Items.items((k,v)->e.getRegistry().register(v.setRegistryName(k)));}',
       'private void entities(RegistryEvent.Register<EntityType<?>> e){load();Items.entities((k,v)->e.getRegistry().register(v.setRegistryName(k)));}',
       'private void particles(RegistryEvent.Register<ParticleType<?>> e){load();Items.particles((k,v)->e.getRegistry().register(v.setRegistryName(k)));}',
       'private void setup(net.minecraftforge.fml.event.lifecycle.FMLCommonSetupEvent e){',
       '    e.enqueueWork(()->{',
       '        Registry.register(Registry.CHUNK_GENERATOR,Terrain.ID,Terrain.CODEC);',
       '        Registry.register(Registry.BIOME_SOURCE,Terrain.ID,Terrain.ClimateBands.CODEC);',
       '    });',
       '}',
       'private void attributes'
    ].join('\n    '))
    .replace('net.minecraftforge.client.event.RegisterKeyMappingsEvent','net.minecraftforge.fml.event.lifecycle.FMLClientSetupEvent')
    .replace('ClientScripts.register(event::register,sender);','event.enqueueWork(()->ClientScripts.register(net.minecraftforge.client.ClientRegistry::registerKeyBinding,sender));')
    .replace('RegisterParticleProvidersEvent','ParticleFactoryRegisterEvent').replace('e.register(type,Visuals::provider)','net.minecraft.client.Minecraft.getInstance().particleEngine.register(type,Visuals::provider)')
 }
}
