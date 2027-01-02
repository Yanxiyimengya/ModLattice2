// Before world-gen registries and attributes attached to entity types.
module.exports=function adapt(src,loader){
 const fabric=loader==='fabric'
 const dimensions='net.minecraft.world.level.dimension.DimensionType'
 const attributes='net.minecraft.world.entity.monster.SharedMonsterAttributes'
 for(const f in src)src[f]=src[f]
   .replaceAll('.overworld()', '.getLevel('+dimensions+'.OVERWORLD)')
   .replaceAll('.getWorldData()', '.getLevel('+dimensions+'.OVERWORLD).getLevelData()')
   .replace('ResourceKey.create(Registry.DIMENSION_REGISTRY,dimensionId(a[0]))',dimensions+'.getByName(dimensionId(a[0]))')
   .replaceAll('.isOnGround()', '.onGround')
   .replaceAll('net.minecraft.world.entity.ai.attributes.Attributes',attributes)
   .replaceAll('getAttributeBaseValue('+attributes+'.MAX_HEALTH)','getAttribute('+attributes+'.MAX_HEALTH).getBaseValue()')
   .replaceAll(',net.minecraft.Util.NIL_UUID','')
   .replaceAll('Vec3.atLowerCornerOf(pos)','new Vec3(pos)')
   .replaceAll('level.getAllEntities()','level.getEntities((net.minecraft.world.entity.EntityType<?>)null,e->true)')
   .replace('overworld.setDefaultSpawnPos(p,0)','overworld.setSpawnPos(p)')
   .replace('broadcastMessage(text(a[0]),net.minecraft.network.chat.ChatType.SYSTEM)','broadcastMessage(text(a[0]),false)')
   .replaceAll('world.item.context.BlockPlaceContext','world.item.BlockPlaceContext')
 src['ScriptObjects.java']=src['ScriptObjects.java']
   .replace('Vec3.atCenterOf(p)','new Vec3(p).add(.5,.5,.5)').replace('Vec3.atBottomCenterOf(p)','new Vec3(p).add(.5,0,.5)')
   .replace('||e instanceof net.minecraft.world.entity.monster.Strider','')
   .replace('entity(projectile.getOwner())','entity(ScriptHooks.owner(e))').replace('projectile.hurtMarked','e.hurtMarked')
   .replace('e.changeDimension(l)','e.changeDimension(l.dimension.getType())')
   .replace('level.registryAccess().registryOrThrow(Registry.BIOME_REGISTRY)','Registry.BIOME')
   .replaceAll('level.dimension().location()',dimensions+'.getName(level.dimension.getType())')
   .replaceAll('level.setWeatherParameters(','ScriptHooks.weather(level,')
 src['ScriptHooks.java']=src['ScriptHooks.java']
   .replace('level.getBlockState(pos).is(state.getBlock())','level.getBlockState(pos).getBlock()==state.getBlock()')
   .replace('public static Runnable impact(Projectile projectile,HitResult hit){',[
    'static net.minecraft.world.entity.Entity owner(net.minecraft.world.entity.Entity e){',
    '    if(e instanceof net.minecraft.world.entity.projectile.AbstractArrow a)return a.getOwner();',
    '    if(e instanceof net.minecraft.world.entity.projectile.ThrowableProjectile t)return t.getOwner();',
    '    if(e instanceof net.minecraft.world.entity.projectile.AbstractHurtingProjectile h)return h.owner;',
    '    return null;',
    '}',
    'static void weather(ServerLevel level,int clear,int duration,boolean rain,boolean thunder){',
    '    var data=level.getLevelData();',
    '    data.setClearWeatherTime(clear);data.setRainTime(duration);data.setThunderTime(duration);',
    '    data.setRaining(rain);data.setThundering(thunder);',
    '}',
    'public static Runnable impact(net.minecraft.world.entity.Entity projectile,HitResult hit){'
   ].join('\n    ')).replace('projectile.getOwner()','owner(projectile)')
 const methods=fabric?['method_7457','method_7469']:['func_184549_a','func_70227_a']
 const desc='(Lnet/minecraft/'+(fabric?'class_239':'util/math/RayTraceResult')+';)V'
 src['ProjectileMixin.java']=src['ProjectileMixin.java']
   .replace('@Mixin(Projectile.class)','@Mixin({net.minecraft.world.entity.projectile.AbstractArrow.class,net.minecraft.world.entity.projectile.AbstractHurtingProjectile.class})')
   .replaceAll(/method=\{[^}]*\}/g,'method={'+methods.map(m=>'"'+m+desc+'"').join(',')+'}')
   .replace('(Projectile)(Object)this','(net.minecraft.world.entity.Entity)(Object)this')
 src['ThrownMixin.java']=require('fs').readFileSync(__dirname+'/ThrownMixin.java','utf8')
   .replaceAll('TICK',fabric?'method_5773()V':'func_70071_h_()V')
   .replaceAll('ON_HIT','Lnet/minecraft/'+(fabric?'class_1682;method_7492':'entity/projectile/ThrowableEntity;func_70184_a')+desc)
 src['Items.java']=src['Items.java']
    .replace(/^import .*BlockBehaviour;\n/m,'')
    .replace('BlockBehaviour.Properties','Block.Properties')
    .replace('.lightLevel(state->glow)','')
    .replace(/new Block\(settings\)\s*\{/, 'new Block(settings){\n                @Override public int getLightEmission(BlockState state){return glow;}')
    .replace('.clientTrackingRange(10).updateInterval(1)','')
    .replace(/    static void attributes\([^]*?    static void particles/,'    static void particles')
    .replace('if(!spec.has("melee"))return;',[
      'getAttribute('+attributes+'.MAX_HEALTH).setBaseValue(spec.get("health").getAsDouble());',
      'setHealth(getMaxHealth());',
      'getAttribute('+attributes+'.MOVEMENT_SPEED).setBaseValue(spec.get("speed").getAsDouble());',
      'if(!spec.has("melee"))return;',
      'var attack=getAttribute('+attributes+'.ATTACK_DAMAGE);',
      'if(attack==null)attack=getAttributes().registerAttribute('+attributes+'.ATTACK_DAMAGE);',
      'attack.setBaseValue(spec.getAsJsonObject("melee").get("damage").getAsDouble());'
    ].join('\n            '))
 src['ClientScripts.java']=src['ClientScripts.java'].replace('getTranslatedKeyMessage().getString()','getTranslatedKeyMessage()')
 src['FormScreen.java']=src['FormScreen.java']
   .replace(/^import .*FormattedCharSequence;\n/m,'').replaceAll('FormattedCharSequence','String')
   .replace('width,20,text,cb','width,20,text.getString(),cb')
   .replace('new net.minecraft.network.chat.TextComponent(label(schema,"body",""))','label(schema,"body","")')
   .replace('new net.minecraft.network.chat.TextComponent(""),(values.get','(values.get')
   .replaceAll('new net.minecraft.network.chat.TextComponent(ScriptVM.str(values.get(index).getAsDouble()))','ScriptVM.str(values.get(index).getAsDouble())')
   .replace('setMessage(value.get())','setMessage(value.get().getString())')
   .replace('w,20,title)','w,20,title.getString())')
   .replace('void render(PoseStack g,int x,int y,float dt){','void render(int x,int y,float dt){PoseStack g=new PoseStack();')
   .replaceAll('plainSubstrByWidth','substrByWidth')
   .replace(/(hLine|drawString|drawShadow|fill|super.render)\(g,/g,'$1(')
   .replace('renderTooltip(g,new net.minecraft.network.chat.TextComponent(r.get("tooltip").getAsString()),','renderTooltip(r.get("tooltip").getAsString(),')
 src['Visuals.java']=src['Visuals.java']
   .replace('sprites,level,x,y,z,vx,vy,vz','sprites,(net.minecraft.client.multiplayer.ClientLevel)level,x,y,z,vx,vy,vz')
   .replace('mc.options.getCameraType().isFirstPerson()','mc.options.thirdPersonView==0')
   .replace(/(player|e)\.getPosition\(partial\)/g,'new Vec3($1.xo+($1.getX()-$1.xo)*partial,$1.yo+($1.getY()-$1.yo)*partial,$1.zo+($1.getZ()-$1.zo)*partial)')
 if(fabric){
   src['Items.java']=src['Items.java'].replace(/EntityType\.Builder\.<PathfinderMob>of\([^]*?\.build\(key.toString\(\)\);/,[
      'net.fabricmc.fabric.api.object.builder.v1.entity.FabricEntityTypeBuilder.<PathfinderMob>create(',
      '    MobCategory.CREATURE,(entity,level)->new Actor(entity,level,spec))',
      '    .dimensions(EntityDimensions.scalable(spec.get("width").getAsFloat(),spec.get("height").getAsFloat())).build();'
   ].join('\n            '))
   src['FabricItems.java']=src['FabricItems.java']
      .replace(/        Registry.register\(Registry.CHUNK_GENERATOR.*\n.*BIOME_SOURCE.*\n/,'        LegacyWorld.register();\n')
      .replace(/^.*FabricDefaultAttributeRegistry.*\n/m,'')
 }else{
   src['ForgeItems.java']=src['ForgeItems.java']
      .replace('bus.addListener(this::setup);','load();LegacyWorld.register(bus);')
      .replace(/.*(?:this::unloaded|this::attributes).*\n/g,'')
      .replace(/    private void unloaded[^]*?\n    \}/,'')
      .replace(/    private void setup\([^]*?    private void trade/,'    private void trade')
      .replace('event.getHitVec()','event.getFace()==null?null:new net.minecraft.world.phys.BlockHitResult(new net.minecraft.world.phys.Vec3(event.getPos()).add(.5,.5,.5),event.getFace(),event.getPos(),false)')
      .replace('event.enqueueWork(()->ClientScripts.register(net.minecraftforge.fml.client.registry.ClientRegistry::registerKeyBinding,sender));','ClientScripts.register(net.minecraftforge.fml.client.registry.ClientRegistry::registerKeyBinding,sender);')
   src['UnloadMixin.java']=src['UnloadMixin.java'].replace('method_5650','func_70106_y')
 }
 require('./world15.cjs')(src,fabric)
}
