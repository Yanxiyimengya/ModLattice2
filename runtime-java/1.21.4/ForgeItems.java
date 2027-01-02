package org.modlattice.items;

import net.minecraft.core.registries.Registries;
import net.minecraftforge.fml.ModList;
import net.minecraftforge.fml.common.Mod;
import net.minecraftforge.registries.RegisterEvent;
import net.minecraftforge.fml.javafmlmod.FMLJavaModLoadingContext;

@Mod("modlattice_items")
public final class ForgeItems {
    public ForgeItems(FMLJavaModLoadingContext context) {
        var channel=net.minecraftforge.network.ChannelBuilder.named("modlattice_items:forms").simpleChannel();
        channel.messageBuilder(ScriptForms.Wire.class)
            .encoder((wire,buf)->ScriptForms.Wire.CODEC.encode(buf,wire))
            .decoder(buf->ScriptForms.Wire.CODEC.decode(buf))
            .consumerMainThread((wire,ctx)->{
                if(ctx.getSender()!=null)ScriptForms.receive(ctx.getSender(),wire);
                else FormScreen.open(wire,data->channel.send(data,net.minecraftforge.network.PacketDistributor.SERVER.noArg()));
            }).add();
        ScriptForms.send=(p,wire)->channel.send(wire,net.minecraftforge.network.PacketDistributor.PLAYER.with(p));
        var messages=net.minecraftforge.network.ChannelBuilder.named("modlattice_items:messages").simpleChannel();
        messages.messageBuilder(ScriptNetwork.Wire.class)
            .encoder((wire,buf)->ScriptNetwork.Wire.CODEC.encode(buf,wire))
            .decoder(buf->ScriptNetwork.Wire.CODEC.decode(buf))
            .consumerMainThread((wire,ctx)->{
                if(ctx.getSender()!=null)ScriptNetwork.receive(ctx.getSender(),wire);
                else ClientScripts.receive(wire);
            }).add();
        ScriptNetwork.send=(p,wire)->messages.send(wire,net.minecraftforge.network.PacketDistributor.PLAYER.with(p));
        context.getModEventBus().addListener(this::register);
        context.getModEventBus().addListener(this::attributes);
        context.getModEventBus().addListener(this::creative);
        net.minecraftforge.common.MinecraftForge.EVENT_BUS.addListener(this::trade);
        var events=net.minecraftforge.common.MinecraftForge.EVENT_BUS;
        events.addListener(this::tick);
        events.addListener(this::stop);
        events.addListener(this::use);
        events.addListener(this::target);
        events.addListener(this::interact);
        events.addListener(this::destroy);
        events.addListener(this::strike);
        events.addListener(this::hurt);
        events.addListener(this::damage);
        events.addListener(this::death);
        events.addListener(this::loaded);
        events.addListener(this::unloaded);
        events.addListener(this::place);
        if (net.minecraftforge.fml.loading.FMLEnvironment.dist.isClient()) {
            Client.sender=wire->messages.send(wire,net.minecraftforge.network.PacketDistributor.SERVER.noArg());
            context.getModEventBus().addListener(Client::keys);
            events.addListener(Client::tick);
            context.getModEventBus().addListener(Client::models);
            context.getModEventBus().addListener(Client::sprites);
        }
    }
    private void tick(net.minecraftforge.event.TickEvent.ServerTickEvent.Post event){Scripts.tick(event.getServer());}
    private void stop(net.minecraftforge.event.server.ServerStoppedEvent event){Scripts.stop(event.getServer());}
    private void use(net.minecraftforge.event.entity.player.PlayerInteractEvent.RightClickItem event){
        if(event.getEntity() instanceof net.minecraft.server.level.ServerPlayer p&&!p.isSpectator()&&event.getHand()==net.minecraft.world.InteractionHand.MAIN_HAND&&
            Scripts.use(p,event.getItemStack())){
            event.setCancellationResult(net.minecraft.world.InteractionResult.FAIL);
            event.setCanceled(true);
        }
    }
    private void target(net.minecraftforge.event.entity.player.PlayerInteractEvent.EntityInteract event){
        if(event.getEntity() instanceof net.minecraft.server.level.ServerPlayer p&&!p.isSpectator()&&event.getHand()==net.minecraft.world.InteractionHand.MAIN_HAND&&
            Scripts.target(p,event.getTarget(),event.getItemStack())){
            event.setCancellationResult(net.minecraft.world.InteractionResult.FAIL);
            event.setCanceled(true);
        }
    }
    private void interact(net.minecraftforge.event.entity.player.PlayerInteractEvent.RightClickBlock event){
        if(event.getEntity() instanceof net.minecraft.server.level.ServerPlayer p&&!p.isSpectator()&&event.getHand()==net.minecraft.world.InteractionHand.MAIN_HAND&&
            Scripts.interact(p,event.getHitVec(),event.getItemStack())){
            event.setCancellationResult(net.minecraft.world.InteractionResult.FAIL);
            event.setCanceled(true);
        }
    }
    private void strike(net.minecraftforge.event.entity.player.PlayerInteractEvent.LeftClickBlock event){
        if(event.getEntity() instanceof net.minecraft.server.level.ServerPlayer p&&event.getAction().name().equals("START"))
            ScriptEvents.strike(p,event.getPos(),event.getFace());
    }
    private void destroy(net.minecraftforge.event.level.BlockEvent.BreakEvent event){
        if(event.getPlayer() instanceof net.minecraft.server.level.ServerPlayer p&&Scripts.destroy(p,event.getPos(),event.getState()))event.setCanceled(true);
    }
    private void hurt(net.minecraftforge.event.entity.living.LivingHurtEvent event){
        if(Scripts.hurt(event.getEntity(),event.getSource(),event.getAmount(),true))event.setCanceled(true);
    }
    private void damage(net.minecraftforge.event.entity.living.LivingDamageEvent event){
        Scripts.hurt(event.getEntity(),event.getSource(),event.getAmount(),false);
    }
    private void death(net.minecraftforge.event.entity.living.LivingDeathEvent event){
        Scripts.death(event.getEntity(),event.getSource());
    }
    private void loaded(net.minecraftforge.event.entity.EntityJoinLevelEvent event){
        Scripts.loaded(event.getEntity());
    }
    private void unloaded(net.minecraftforge.event.entity.EntityLeaveLevelEvent event){
        Scripts.unloaded(event.getEntity());
    }
    private void place(net.minecraftforge.event.level.BlockEvent.EntityPlaceEvent event){
        if(event.getEntity() instanceof net.minecraft.server.level.ServerPlayer p)Scripts.place(p,event.getPos());
    }
    private static boolean loaded;
    private void register(RegisterEvent event) {
        if(!loaded) {
            loaded=true;
            for(var mod:ModList.get().getMods())Items.load(mod.getModId(),mod.getOwningFile().getFile().findResource(Items.FILE));
        }
        var key=event.getRegistryKey();
        if(key.equals(Registries.CHUNK_GENERATOR))event.register(Registries.CHUNK_GENERATOR,Terrain.ID,()->Terrain.CODEC);
        if(key.equals(Registries.BIOME_SOURCE))event.register(Registries.BIOME_SOURCE,Terrain.ID,()->Terrain.ClimateBands.CODEC);
        if(key.equals(Registries.BLOCK))Items.blocks((k,v)->event.register(Registries.BLOCK,k,()->v));
        if(key.equals(Registries.BLOCK_ENTITY_TYPE))StorageBlock.register((k,v)->event.register(Registries.BLOCK_ENTITY_TYPE,k,()->v));
        if(key.equals(Registries.ITEM))Items.items((k,v)->event.register(Registries.ITEM,k,()->v));
        if(key.equals(Registries.ENTITY_TYPE))Items.entities((k,v)->event.register(Registries.ENTITY_TYPE,k,()->v));
        if(key.equals(Registries.PARTICLE_TYPE))Items.particles((k,v)->event.register(Registries.PARTICLE_TYPE,k,()->v));
    }
    private void attributes(net.minecraftforge.event.entity.EntityAttributeCreationEvent e){
        Items.attributes((type,attrs)->e.put(type,attrs.build()));
    }
    private void creative(net.minecraftforge.event.BuildCreativeModeTabContentsEvent e){
        if(!"minecraft".equals(e.getTabKey().location().getNamespace()))return;
        var list=Items.tabs.get(e.getTabKey().location().getPath());
        if(list!=null)list.forEach(item->e.accept(item));
    }
    private void trade(net.minecraftforge.event.village.VillagerTradesEvent e){
        if(e.getType()==net.minecraft.world.entity.npc.VillagerProfession.FARMER)
            Items.trades((level,offer)->e.getTrades().get(level).add(offer));
    }
    static class Client {
        static java.util.function.Consumer<ScriptNetwork.Wire> sender;
        static void keys(net.minecraftforge.client.event.RegisterKeyMappingsEvent event){
            ClientScripts.register(event::register,sender);
        }
        static void tick(net.minecraftforge.event.TickEvent.ClientTickEvent.Post event){ClientScripts.tick();}
        static void models(net.minecraftforge.client.event.EntityRenderersEvent.RegisterRenderers e){
            Items.mobs.forEach((id,type)->e.registerEntityRenderer(type,Visuals.renderer(id)));
            Items.effects.forEach((id,type)->e.registerEntityRenderer(type,Visuals.effect(id)));
        }
        static void sprites(net.minecraftforge.client.event.RegisterParticleProvidersEvent e){
            Items.particles.forEach((id,type)->e.registerSpriteSet(type,Visuals::provider));
        }
    }
}
