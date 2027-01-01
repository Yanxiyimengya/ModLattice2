// Minecraft 1.19.2, the last release before registry/key constants and creative tabs split.
module.exports=function adapt(src,loader){
 // Gson 2.8 cannot populate final record components. Reuse the Fabric 1.14-18 evaluator.
 src['Motion.java']=require('../portable/build.cjs').motion().replace('org.modlattice.portable','org.modlattice.items')
 src['PlayerPoses.java']=src['PlayerPoses.java'].replace('program.clips()','program.clips').replace('clip.length()','clip.length')
 const source='net.minecraft.world.damagesource.DamageSource'
 for(const name of Object.keys(src)){
   src[name]=src[name]
    .replace(/^import net\.minecraft\.core\.registries\..*;/gm,'import net.minecraft.core.Registry;')
    .replace(/(?<!BuiltIn)Registries\.(\w+)/g,'Registry.$1_REGISTRY')
    .replaceAll('BuiltInRegistries.','Registry.')
    .replaceAll('.serverLevel()','.getLevel()').replaceAll('.level()','.level').replaceAll('.onGround()','.isOnGround()')
    .replaceAll('BlockPos.containing(','new BlockPos(')
 }
 src['ScriptObjects.java']=src['ScriptObjects.java']
   .replace('var sources=e.damageSources();','')
   .replace('sources.explosion(owner,owner)',source+'.explosion(owner instanceof LivingEntity living?living:null)')
   .replace('sources.explosion((Entity)null,null)',source+'.explosion((LivingEntity)null)')
   .replace(/(?<!\.)sources\.(\w+)\(\)/g,(_,k)=>source+'.'+(k==='fellOutOfWorld'?'OUT_OF_WORLD':k.replace(/[A-Z]/g,s=>'_'+s).toUpperCase()))
   .replace(/sources\.(mobAttack|playerAttack|thrown)/g,source+'.$1')
   .replaceAll('.liquid()','.getMaterial().isLiquid()').replace('e.extinguishFire()','e.clearFire()')
   .replace('Registry.SOUND_EVENT.wrapAsHolder(sound)','sound')
   .replace('boolean ok=e.teleportTo(l,v.x,v.y,v.z,Set.of(),yaw,pitch);',[
    'if(e instanceof ServerPlayer player)player.teleportTo(l,v.x,v.y,v.z,yaw,pitch);',
    'else {',
    '    if(e.level!=l)e=e.changeDimension(l);',
    '    if(e==null)return false;',
    '    e.teleportTo(v.x,v.y,v.z);e.setYRot(yaw);e.setXRot(pitch);',
    '}',
    'boolean ok=true;'].join('\n        '))
 src['ScriptCommands.java']=src['ScriptCommands.java'].replace('sendSuccess(()->message','sendSuccess(message')
 src['ScriptHooks.java']=src['ScriptHooks.java'].replace('blast.interactsWithBlocks()','!candidates.isEmpty()').replace('blast.getDirectSourceEntity()','blast.getSourceMob()')
 src['Effect.java']=src['Effect.java']
   .replace(/(?<!\.)level\(\)/g,'level')
   .replace('EntityDataAccessor<Long>','EntityDataAccessor<String>').replace('EntityDataSerializers.LONG','EntityDataSerializers.STRING')
   .replace('START,level.getGameTime()','START,Long.toString(level.getGameTime())').replace('START,-1L','START,"-1"')
   .replace('entityData.get(START)','Long.parseLong(entityData.get(START))')
   .replace('final class Effect extends Entity {','final class Effect extends Entity {\n    @Override public net.minecraft.network.protocol.Packet<?> getAddEntityPacket(){return new net.minecraft.network.protocol.game.ClientboundAddEntityPacket(this);}')
 src['Visuals.java']=src['Visuals.java']
   .replaceAll('e.getEntityData().get(Effect.START)','Long.parseLong(e.getEntityData().get(Effect.START))')
   .replace('import com.mojang.math.Axis;','import com.mojang.math.Vector3f;').replace('Axis.YP','Vector3f.YP')
   .replaceAll('.walkAnimation.speed(partial)','.animationSpeed').replaceAll('.walkAnimation.position(partial)','.animationPosition')
 src['FormScreen.java']=src['FormScreen.java']
   .replace('import net.minecraft.client.gui.GuiGraphics;','import com.mojang.blaze3d.vertex.PoseStack;')
   .replaceAll('GuiGraphics','PoseStack').replace('Button.builder(text,cb).bounds(x,y,width,20).build()','new Button(x,y,width,20,text,cb)')
   .replace('edit.setHint(Component.literal(label(r,"hint","")))','edit.setSuggestion(label(r,"hint",""))')
   .replace(/if\(widget!=null&&r.has\("tooltip"\)\).+;/,'if(widget!=null&&r.has("tooltip")){var w=widget;labels.add(g->{if(w.isHoveredOrFocused())renderTooltip(g,Component.literal(r.get("tooltip").getAsString()),w.x,w.y);});}')
   .replaceAll('g.drawString(font,','drawString(g,font,').replaceAll('g.hLine(','hLine(g,').replaceAll('g.fill(','fill(g,')
 src['Terrain.java']=src['Terrain.java']
   .replace('RecordCodecBuilder.create(b->b.group(','RecordCodecBuilder.create(b->commonCodec(b).and(b.group(')
   .replace(').apply(b,Terrain::new)',' )).apply(b,Terrain::new)')
   .replace('this.biomes=biomes','super(biomes);this.biomes=biomes')
   .replace(/^.*collectPossibleBiomes.*\n/m,'')
   .replace('private Terrain(BiomeSource','private Terrain(Registry<net.minecraft.world.level.levelgen.structure.StructureSet> sets,BiomeSource')
   .replace('super(biomes,b->decorate','super(sets,Optional.empty(),biomes,b->decorate')
   .replace(/(\w+.getAsJsonArray\("\w+"\))\.asList\(\).stream\(\)/g,'java.util.stream.StreamSupport.stream($1.spliterator(),false)')
   .replace('ChunkGeneratorStructureState state','RandomState state')
   .replace('StructureTemplateManager templates){','StructureTemplateManager templates,long seed){')
   .replace('chunk,templates);','chunk,templates,seed);')
 src['Items.java']=src['Items.java'].replaceAll('MapColor','MaterialColor')
   .replace('Properties.of()','Properties.of(net.minecraft.world.level.material.Material.STONE)').replace('settings.mapColor(','settings.color(')
   .replace('static void tab(',[
     'static Item.Properties settings(String tab){',
     '    var p=new Item.Properties();',
     '    if(tab.equals("none"))return p;',
     '    return p.tab(switch(tab){',
     '        case "building_blocks"->CreativeModeTab.TAB_BUILDING_BLOCKS;',
     '        case "combat"->CreativeModeTab.TAB_COMBAT;',
     '        case "tools_and_utilities"->CreativeModeTab.TAB_TOOLS;',
     '        case "food_and_drinks"->CreativeModeTab.TAB_FOOD;',
     '        case "redstone_blocks"->CreativeModeTab.TAB_REDSTONE;',
     '        case "functional_blocks","colored_blocks","natural_blocks"->CreativeModeTab.TAB_DECORATIONS;',
     '        default->CreativeModeTab.TAB_MISC;',
     '    });',
     '}',
     'static void tab('].join('\n    '))
   .replace('0xbfea55,new Item.Properties()','0xbfea55,settings("spawn_eggs")')
   .replaceAll('var properties=new Item.Properties()','var properties=settings(spec.get("tab").getAsString())')
 if(loader==='fabric')src['FabricItems.java']=src['FabricItems.java'].replace(/        Items\.tabs\.forEach[^]*?        var farmer=/,'        var farmer=')
 else src['ForgeItems.java']=src['ForgeItems.java'].replace('context.getModEventBus().addListener(this::creative);','')
  .replace(/    private void creative[^]*?    private void trade/,'    private void trade')
  .replace('&&event.getAction().name().equals("START")','').replace('e.registerSpriteSet','e.register')
}
