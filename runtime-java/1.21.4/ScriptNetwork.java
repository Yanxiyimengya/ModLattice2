package org.modlattice.items;

import java.util.*;
import java.util.function.BiConsumer;
import net.minecraft.network.FriendlyByteBuf;
import net.minecraft.network.codec.StreamCodec;
import net.minecraft.network.protocol.common.custom.CustomPacketPayload;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.server.level.ServerPlayer;
import static org.modlattice.items.ScriptVM.*;

// One transport per loader. A packet never supplies the player, the schema,
// script code or a callback. Each endpoint reads its own installed manifest.
final class ScriptNetwork {
    record Wire(ScriptProtocol.Packet packet) implements CustomPacketPayload {
        static final Type<Wire> TYPE=new Type<>(ResourceLocation.parse("modlattice_items:messages"));
        static final StreamCodec<FriendlyByteBuf,Wire> CODEC=StreamCodec.of(
            (b,w)->{var p=w.packet;b.writeUtf(p.owner(),64);b.writeUtf(p.id(),96);b.writeVarInt(p.version());b.writeUtf(p.body(),4096);},
            b->new Wire(new ScriptProtocol.Packet(b.readUtf(64),b.readUtf(96),b.readVarInt(),b.readUtf(4096))));
        @Override public Type<Wire> type(){return TYPE;}
    }
    private final ScriptProtocol protocol=new ScriptProtocol(Items.sources);
    static BiConsumer<ServerPlayer,Wire> send;
    private static ScriptNetwork server;
    private final Map<net.minecraft.server.network.ServerGamePacketListenerImpl,ScriptProtocol.Window> incoming=new WeakHashMap<>(),outgoing=new WeakHashMap<>();
    static void start(){server=new ScriptNetwork();}
    static void stop(){server=null;}
    private static boolean active(ServerPlayer p){
        return server!=null&&Scripts.activeLevel(p.serverLevel())&&!p.hasDisconnected()&&
            p.serverLevel().getServer().getPlayerList().getPlayer(p.getUUID())==p;
    }
    static void install(Scripts module){
        String owner=module.vm.namespace;
        module.javaApi.field("afterEvents",module.signals("net."+owner+".","messageReceive"))
            .fn("sendToPlayer",a->{
                mutable();
                if(a.length!=3||!(a[0] instanceof ScriptObjects.Actor target)||!(target.actor instanceof ServerPlayer p)
                    ||send==null||!active(p))return false;
                var wire=server.protocol.encode(owner,a[1],a[2],false);
                if(wire==null||!server.outgoing.computeIfAbsent(p.connection,k->new ScriptProtocol.Window()).take(p.serverLevel().getServer().getTickCount()))return false;
                send.accept(p,new Wire(wire));
                return true;
            });
    }
    static void receive(ServerPlayer p,Wire wire){
        if(!active(p)||!server.incoming.computeIfAbsent(p.connection,k->new ScriptProtocol.Window()).take(p.serverLevel().getServer().getTickCount()))return;
        var data=server.protocol.decode(wire.packet,true);
        if(data!=null)Scripts.emit("net."+wire.packet.owner()+".messageReceive",m->ScriptProtocol.event(wire.packet,data).field("player",m.entity(p)));
    }
}
