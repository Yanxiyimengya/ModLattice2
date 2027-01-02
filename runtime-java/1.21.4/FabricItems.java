package org.modlattice.items;

import net.fabricmc.api.ModInitializer;
import net.fabricmc.loader.api.FabricLoader;
import net.minecraft.core.Registry;
import net.minecraft.core.registries.BuiltInRegistries;

public final class FabricItems implements ModInitializer {
    @Override public void onInitialize() {
        for (var mod : FabricLoader.getInstance().getAllMods())
            mod.findPath(Items.FILE).ifPresent(path -> Items.load(mod.getMetadata().getId(), path));
        Registry.register(BuiltInRegistries.CHUNK_GENERATOR,Terrain.ID,Terrain.CODEC);
        Registry.register(BuiltInRegistries.BIOME_SOURCE,Terrain.ID,Terrain.ClimateBands.CODEC);
        net.fabricmc.fabric.api.networking.v1.PayloadTypeRegistry.playS2C().register(ScriptForms.Wire.TYPE,ScriptForms.Wire.CODEC);
        net.fabricmc.fabric.api.networking.v1.PayloadTypeRegistry.playC2S().register(ScriptForms.Wire.TYPE,ScriptForms.Wire.CODEC);
        net.fabricmc.fabric.api.networking.v1.ServerPlayNetworking.registerGlobalReceiver(ScriptForms.Wire.TYPE,
            (wire,ctx)->ScriptForms.receive(ctx.player(),wire));
        ScriptForms.send=(p,wire)->net.fabricmc.fabric.api.networking.v1.ServerPlayNetworking.send(p,wire);
        net.fabricmc.fabric.api.networking.v1.PayloadTypeRegistry.playS2C().register(ScriptNetwork.Wire.TYPE,ScriptNetwork.Wire.CODEC);
        net.fabricmc.fabric.api.networking.v1.PayloadTypeRegistry.playC2S().register(ScriptNetwork.Wire.TYPE,ScriptNetwork.Wire.CODEC);
        net.fabricmc.fabric.api.networking.v1.ServerPlayNetworking.registerGlobalReceiver(ScriptNetwork.Wire.TYPE,
            (wire,ctx)->ScriptNetwork.receive(ctx.player(),wire));
        ScriptNetwork.send=(p,wire)->net.fabricmc.fabric.api.networking.v1.ServerPlayNetworking.send(p,wire);
        net.fabricmc.fabric.api.event.player.AttackBlockCallback.EVENT.register((player,level,hand,pos,face)->{
            if(player instanceof net.minecraft.server.level.ServerPlayer p&&hand==net.minecraft.world.InteractionHand.MAIN_HAND)
                ScriptEvents.strike(p,pos,face);
            return net.minecraft.world.InteractionResult.PASS;
        });
        net.fabricmc.fabric.api.event.player.PlayerBlockBreakEvents.BEFORE.register((l,player,pos,state,be)->
            !(player instanceof net.minecraft.server.level.ServerPlayer p&&Scripts.destroy(p,pos,state)));
        net.fabricmc.fabric.api.event.player.UseItemCallback.EVENT.register((player,l,hand)->
            player instanceof net.minecraft.server.level.ServerPlayer p&&hand==net.minecraft.world.InteractionHand.MAIN_HAND&&Scripts.use(p,p.getItemInHand(hand))
                ?net.minecraft.world.InteractionResult.FAIL:net.minecraft.world.InteractionResult.PASS);
        net.fabricmc.fabric.api.event.player.UseEntityCallback.EVENT.register((player,l,hand,e,hit)->
            player instanceof net.minecraft.server.level.ServerPlayer p&&hand==net.minecraft.world.InteractionHand.MAIN_HAND&&Scripts.target(p,e,p.getItemInHand(hand))
                ?net.minecraft.world.InteractionResult.FAIL:net.minecraft.world.InteractionResult.PASS);
        net.fabricmc.fabric.api.entity.event.v1.ServerLivingEntityEvents.ALLOW_DAMAGE.register((e,s,n)->!Scripts.hurt(e,s,n,true));
        net.fabricmc.fabric.api.entity.event.v1.ServerLivingEntityEvents.AFTER_DAMAGE.register((e,s,base,n,blocked)->{if(!blocked)Scripts.hurt(e,s,n,false);});
        net.fabricmc.fabric.api.entity.event.v1.ServerLivingEntityEvents.AFTER_DEATH.register(Scripts::death);
        net.fabricmc.fabric.api.event.lifecycle.v1.ServerEntityEvents.ENTITY_LOAD.register((e,l)->Scripts.loaded(e));
        net.fabricmc.fabric.api.event.lifecycle.v1.ServerEntityEvents.ENTITY_UNLOAD.register((e,l)->Scripts.unloaded(e));
        net.fabricmc.fabric.api.event.lifecycle.v1.ServerTickEvents.END_SERVER_TICK.register(Scripts::tick);
        net.fabricmc.fabric.api.event.lifecycle.v1.ServerLifecycleEvents.SERVER_STOPPED.register(Scripts::stop);
        net.fabricmc.fabric.api.event.player.UseBlockCallback.EVENT.register((player,world,hand,hit)->{
            if(player instanceof net.minecraft.server.level.ServerPlayer p && !p.isSpectator() && hand==net.minecraft.world.InteractionHand.MAIN_HAND)
                if(Scripts.interact(p,hit,p.getItemInHand(hand)))return net.minecraft.world.InteractionResult.FAIL;
            return net.minecraft.world.InteractionResult.PASS;
        });
        Items.blocks((k,v)->Registry.register(BuiltInRegistries.BLOCK,k,v));
        StorageBlock.register((k,v)->Registry.register(BuiltInRegistries.BLOCK_ENTITY_TYPE,k,v));
        Items.items((k,v)->Registry.register(BuiltInRegistries.ITEM,k,v));
        Items.entities((k,v)->Registry.register(BuiltInRegistries.ENTITY_TYPE,k,v));
        Items.attributes(net.fabricmc.fabric.api.object.builder.v1.entity.FabricDefaultAttributeRegistry::register);
        Items.particles((k,v)->Registry.register(BuiltInRegistries.PARTICLE_TYPE,k,v));
        Items.tabs.forEach((key,list)->net.fabricmc.fabric.api.itemgroup.v1.ItemGroupEvents.modifyEntriesEvent(
            net.minecraft.resources.ResourceKey.create(net.minecraft.core.registries.Registries.CREATIVE_MODE_TAB,
                net.minecraft.resources.ResourceLocation.withDefaultNamespace(key)))
            .register(entries->list.forEach(item->((net.minecraft.world.item.CreativeModeTab.Output)entries).accept(item))));
        var farmer=net.minecraft.world.entity.npc.VillagerProfession.FARMER;
        Items.trades((level,offer)->net.fabricmc.fabric.api.object.builder.v1.trade.TradeOfferHelper.registerVillagerOffers(
            farmer,level,(offers,rebalanced)->{
                // Both callbacks receive empty lists, even when the level table
                // is shared. Only append once to each distinct destination.
                if(!rebalanced || net.minecraft.world.entity.npc.VillagerTrades.TRADES.get(farmer)
                    !=net.minecraft.world.entity.npc.VillagerTrades.EXPERIMENTAL_TRADES.get(farmer))offers.add(offer);
            }));
    }
    public static final class Client implements net.fabricmc.api.ClientModInitializer {
        @Override public void onInitializeClient(){
            ClientScripts.register(net.fabricmc.fabric.api.client.keybinding.v1.KeyBindingHelper::registerKeyBinding,
                wire->net.fabricmc.fabric.api.client.networking.v1.ClientPlayNetworking.send(wire));
            net.fabricmc.fabric.api.client.networking.v1.ClientPlayNetworking.registerGlobalReceiver(
                ScriptNetwork.Wire.TYPE,(wire,ctx)->ClientScripts.receive(wire));
            net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents.END_CLIENT_TICK.register(mc->ClientScripts.tick());
            Items.each("blocks",(id,spec)->{
                String layer=spec.get("layer").getAsString();
                if(!layer.equals("solid"))
                    net.fabricmc.fabric.api.blockrenderlayer.v1.BlockRenderLayerMap.INSTANCE.putBlock(Items.blocks.get(id),
                        layer.equals("translucent")?net.minecraft.client.renderer.RenderType.translucent():net.minecraft.client.renderer.RenderType.cutout());
            });
            net.fabricmc.fabric.api.client.networking.v1.ClientPlayNetworking.registerGlobalReceiver(ScriptForms.Wire.TYPE,
                (wire,ctx)->FormScreen.open(wire,data->net.fabricmc.fabric.api.client.networking.v1.ClientPlayNetworking.send(data)));
            Items.mobs.forEach((id,type)->net.fabricmc.fabric.api.client.rendering.v1.EntityRendererRegistry.register(type,Visuals.renderer(id)));
            Items.effects.forEach((id,type)->net.fabricmc.fabric.api.client.rendering.v1.EntityRendererRegistry.register(type,Visuals.effect(id)));
            Items.particles.forEach((id,type)->net.fabricmc.fabric.api.client.particle.v1.ParticleFactoryRegistry.getInstance().register(type,
                sprites->Visuals.provider(sprites)));
        }
    }
}
