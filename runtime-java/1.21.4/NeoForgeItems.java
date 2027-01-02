package org.modlattice.items;

import net.minecraft.core.registries.Registries;
import net.neoforged.fml.ModList;
import net.neoforged.fml.common.Mod;
import net.neoforged.neoforge.registries.RegisterEvent;
import net.neoforged.bus.api.IEventBus;

@Mod("modlattice_items")
public final class NeoForgeItems {
    public NeoForgeItems(IEventBus bus) {
        bus.addListener(this::forms);
        bus.addListener(this::register);
        bus.addListener(this::attributes);
        bus.addListener(this::creative);
        net.neoforged.neoforge.common.NeoForge.EVENT_BUS.addListener(this::trade);
        var events=net.neoforged.neoforge.common.NeoForge.EVENT_BUS;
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
        if (net.neoforged.fml.loading.FMLEnvironment.dist.isClient()) {
            bus.addListener(Client::keys);
            events.addListener(Client::tick);
            bus.addListener(Client::models);
            bus.addListener(Client::sprites);
        }
    }
    private void forms(net.neoforged.neoforge.network.event.RegisterPayloadHandlersEvent event){
        event.registrar("1").playBidirectional(ScriptNetwork.Wire.TYPE,ScriptNetwork.Wire.CODEC,(wire,ctx)->{
            if(ctx.player() instanceof net.minecraft.server.level.ServerPlayer p)ScriptNetwork.receive(p,wire);
            else ClientScripts.receive(wire);
        });
        ScriptNetwork.send=(p,wire)->net.neoforged.neoforge.network.PacketDistributor.sendToPlayer(p,wire);
        event.registrar("1").playBidirectional(ScriptForms.Wire.TYPE,ScriptForms.Wire.CODEC,(wire,ctx)->{
            if(ctx.player() instanceof net.minecraft.server.level.ServerPlayer p)ScriptForms.receive(p,wire);
            else FormScreen.open(wire,data->net.neoforged.neoforge.network.PacketDistributor.sendToServer(data));
        });
        ScriptForms.send=(p,wire)->net.neoforged.neoforge.network.PacketDistributor.sendToPlayer(p,wire);
    }
    private void tick(net.neoforged.neoforge.event.tick.ServerTickEvent.Post event){Scripts.tick(event.getServer());}
    private void stop(net.neoforged.neoforge.event.server.ServerStoppedEvent event){Scripts.stop(event.getServer());}
    private void use(net.neoforged.neoforge.event.entity.player.PlayerInteractEvent.RightClickItem event){
        if(event.getEntity() instanceof net.minecraft.server.level.ServerPlayer p&&!p.isSpectator()&&event.getHand()==net.minecraft.world.InteractionHand.MAIN_HAND&&
            Scripts.use(p,event.getItemStack())){
            event.setCancellationResult(net.minecraft.world.InteractionResult.FAIL);
            event.setCanceled(true);
        }
    }
    private void target(net.neoforged.neoforge.event.entity.player.PlayerInteractEvent.EntityInteract event){
        if(event.getEntity() instanceof net.minecraft.server.level.ServerPlayer p&&!p.isSpectator()&&event.getHand()==net.minecraft.world.InteractionHand.MAIN_HAND&&
            Scripts.target(p,event.getTarget(),event.getItemStack())){
            event.setCancellationResult(net.minecraft.world.InteractionResult.FAIL);
            event.setCanceled(true);
        }
    }
    private void interact(net.neoforged.neoforge.event.entity.player.PlayerInteractEvent.RightClickBlock event){
        if(event.getEntity() instanceof net.minecraft.server.level.ServerPlayer p&&!p.isSpectator()&&event.getHand()==net.minecraft.world.InteractionHand.MAIN_HAND&&
            Scripts.interact(p,event.getHitVec(),event.getItemStack())){
            event.setCancellationResult(net.minecraft.world.InteractionResult.FAIL);
            event.setCanceled(true);
        }
    }
    private void strike(net.neoforged.neoforge.event.entity.player.PlayerInteractEvent.LeftClickBlock event){
        if(event.getEntity() instanceof net.minecraft.server.level.ServerPlayer p&&event.getAction().name().equals("START"))
            ScriptEvents.strike(p,event.getPos(),event.getFace());
    }
    private void destroy(net.neoforged.neoforge.event.level.BlockEvent.BreakEvent event){
        if(event.getPlayer() instanceof net.minecraft.server.level.ServerPlayer p&&Scripts.destroy(p,event.getPos(),event.getState()))event.setCanceled(true);
    }
    private void hurt(net.neoforged.neoforge.event.entity.living.LivingIncomingDamageEvent event){
        if(Scripts.hurt(event.getEntity(),event.getSource(),event.getAmount(),true))event.setCanceled(true);
    }
    private void damage(net.neoforged.neoforge.event.entity.living.LivingDamageEvent.Post event){
        Scripts.hurt(event.getEntity(),event.getSource(),event.getNewDamage(),false);
    }
    private void death(net.neoforged.neoforge.event.entity.living.LivingDeathEvent event){
        Scripts.death(event.getEntity(),event.getSource());
    }
    private void loaded(net.neoforged.neoforge.event.entity.EntityJoinLevelEvent event){
        Scripts.loaded(event.getEntity());
    }
    private void unloaded(net.neoforged.neoforge.event.entity.EntityLeaveLevelEvent event){
        Scripts.unloaded(event.getEntity());
    }
    private void place(net.neoforged.neoforge.event.level.BlockEvent.EntityPlaceEvent event){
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
    private void attributes(net.neoforged.neoforge.event.entity.EntityAttributeCreationEvent e){
        Items.attributes((type,attrs)->e.put(type,attrs.build()));
    }
    private void creative(net.neoforged.neoforge.event.BuildCreativeModeTabContentsEvent e){
        if(!"minecraft".equals(e.getTabKey().location().getNamespace()))return;
        var list=Items.tabs.get(e.getTabKey().location().getPath());
        if(list!=null)list.forEach(item->e.accept(item));
    }
    private void trade(net.neoforged.neoforge.event.village.VillagerTradesEvent e){
        if(e.getType()==net.minecraft.world.entity.npc.VillagerProfession.FARMER)
            Items.trades((level,offer)->e.getTrades().get(level).add(offer));
    }
    static class Client {
        static void keys(net.neoforged.neoforge.client.event.RegisterKeyMappingsEvent event){
            ClientScripts.register(event::register,wire->net.neoforged.neoforge.network.PacketDistributor.sendToServer(wire));
        }
        static void tick(net.neoforged.neoforge.client.event.ClientTickEvent.Post event){ClientScripts.tick();}
        static void models(net.neoforged.neoforge.client.event.EntityRenderersEvent.RegisterRenderers e){
            Items.mobs.forEach((id,type)->e.registerEntityRenderer(type,Visuals.renderer(id)));
            Items.effects.forEach((id,type)->e.registerEntityRenderer(type,Visuals.effect(id)));
        }
        static void sprites(net.neoforged.neoforge.client.event.RegisterParticleProvidersEvent e){
            Items.particles.forEach((id,type)->e.registerSpriteSet(type,Visuals::provider));
        }
    }
}
