package org.modlattice.items;

import java.util.*;
import net.minecraft.server.level.ServerPlayer;

// Before 1.21.2 the vanilla client doesn't transmit unmounted movement keys.
// The packet is advisory only. Its sender is taken from the authenticated connection.
record ControlInput(int bits) {
    private static final Map<Object,ControlInput> byConnection=new WeakHashMap<>();
    private static final Map<Object,ScriptProtocol.Window> rate=new WeakHashMap<>();
    static ControlInput get(ServerPlayer p){
        return byConnection.getOrDefault(p.connection,new ControlInput(p.isShiftKeyDown()?2:0));
    }
    static boolean receive(ServerPlayer p,ScriptProtocol.Packet data){
        if(!data.owner().equals("modlattice_items")||!data.id().equals("input"))return false;
        if(data.version()==1&&data.body().length()==1&&data.body().charAt(0)>=32&&data.body().charAt(0)<96
            &&rate.computeIfAbsent(p.connection,k->new ScriptProtocol.Window()).take(p.serverLevel().getServer().getTickCount()))
            byConnection.put(p.connection,new ControlInput(data.body().charAt(0)-32));
        return true;
    }
    boolean jump(){return (bits&1)!=0;}
    boolean shift(){return (bits&2)!=0;}
    boolean left(){return (bits&4)!=0;}
    boolean right(){return (bits&8)!=0;}
    boolean forward(){return (bits&16)!=0;}
    boolean backward(){return (bits&32)!=0;}
}
