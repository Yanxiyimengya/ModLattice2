package org.modlattice.items;

import java.util.*;
import java.util.function.Consumer;
import com.mojang.blaze3d.platform.InputConstants;
import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ClientPacketListener;
import net.minecraft.network.chat.Component;
import static org.modlattice.items.ScriptVM.*;

// Physical client only. Keys live in Options for the lifetime of the game,
// while script heaps and network windows belong to one play connection.
final class ClientScripts {
    private record Id(String owner,String key){}
    private static final Map<Id,KeyMapping> bindings=new LinkedHashMap<>();
    private static Consumer<ScriptNetwork.Wire> send;
    private static Session session;
    static void register(Consumer<KeyMapping> register,Consumer<ScriptNetwork.Wire> sender){
        send=sender;
        Items.sources.forEach((owner,root)->{
            if(!root.has("scripts"))return;
            for(var row:root.getAsJsonArray("scripts")){
                var spec=row.getAsJsonObject();
                if(!spec.has("keys"))continue;
                for(var key:spec.getAsJsonArray("keys")){
                    var def=key.getAsJsonObject();
                    String id=def.get("id").getAsString();
                    var input=InputConstants.getKey(def.get("defaultKey").getAsString());
                    // Options separates names and key values at the first colon.
                    var mapping=new KeyMapping("key.modlattice."+owner+"."+id.replace(':','/'),input.getType(),input.getValue(),"key.categories.gameplay");
                    register.accept(mapping);
                    bindings.put(new Id(owner,id),mapping);
                }
            }
        });
    }
    static void tick(){
        var mc=Minecraft.getInstance();
        var s=current(mc);
        if(s==null)return;
        s.tick++;
        for(var m:s.modules){m.spent=0;m.api.put("currentTick",(double)s.tick);}
        boolean playing=mc.screen==null&&mc.getOverlay()==null&&!mc.isPaused();
        for(var entry:bindings.entrySet()){
            var id=entry.getKey();
            var key=entry.getValue();
            // A press and release can both arrive between client ticks.
            boolean click=false;
            while(key.consumeClick())click=true;
            boolean down=playing&&key.isDown();
            if(playing&&(click||down)&&s.pressed.add(id))s.change(id,true);
            if(!down&&s.pressed.remove(id))s.change(id,false);
        }
    }
    private static Session current(Minecraft mc){
        var connection=mc.getConnection();
        if(connection==null||mc.player==null||mc.level==null){
            session=null;
            return null;
        }
        if(session==null||session.connection!=connection)session=new Session(connection);
        return session;
    }
    static void receive(ScriptNetwork.Wire wire){
        var mc=Minecraft.getInstance();
        if(!mc.isSameThread())return;
        var s=current(mc);
        if(s==null||!s.incoming.take(s.tick))return;
        var data=s.network.decode(wire.packet(),false);
        if(data!=null)for(var m:s.modules)if(m.vm.namespace.equals(wire.packet().owner()))
            m.emit(m.messages,ScriptProtocol.event(wire.packet(),data));
    }
    private static final class Session {
        final ClientPacketListener connection;
        final ScriptProtocol network=new ScriptProtocol(Items.sources);
        final ScriptProtocol.Window incoming=new ScriptProtocol.Window(),outgoing=new ScriptProtocol.Window();
        final List<ClientScripts> modules=new ArrayList<>();
        final Set<Id> pressed=new HashSet<>();
        int tick;
        Session(ClientPacketListener connection){
            this.connection=connection;
            Items.sources.forEach((owner,root)->{
                if(!root.has("scripts"))return;
                Map<String,ScriptVM> imports=new HashMap<>();
                for(var row:root.getAsJsonArray("scripts")){
                    var spec=row.getAsJsonObject();
                    if(!spec.has("client")||!spec.get("client").getAsBoolean())continue;
                    var path=spec.get("path").getAsString();
                    try{
                        var m=new ClientScripts(this,owner,path,spec,imports);
                        imports.put(path.replaceFirst("\\.ts$",".js"),m.vm);
                        modules.add(m);
                    }catch(RuntimeException e){
                        System.err.println("[ModLattice] client script error "+owner+"/"+path);
                        e.printStackTrace();
                    }
                }
            });
        }
        void change(Id id,boolean down){
            for(var m:modules)if(m.vm.namespace.equals(id.owner))
                m.emit(m.keys,new Host().field("id",id.key).field("pressed",down));
        }
    }
    private final ScriptVM vm;
    private final Obj api=new Host();
    private final List<Fn> keys=new ArrayList<>(),messages=new ArrayList<>();
    private int spent,errors;
    private static Obj signal(List<Fn> handlers){
        return new Host().fn("subscribe",a->{
            if(handlers.size()>=128)throw limit();
            if(a.length!=1||!(a[0] instanceof Fn fn))throw new IllegalArgumentException("Expected one callback");
            handlers.add(fn);return fn;
        }).fn("unsubscribe",a->{handlers.remove(a[0]);return null;});
    }
    private ClientScripts(Session s,String owner,String path,com.google.gson.JsonObject spec,Map<String,ScriptVM> imports){
        vm=new ScriptVM(owner+"/"+path);
        vm.imports.putAll(imports);
        api.field("loader",spec.get("loader").getAsString()).field("currentTick",0d)
            .field("afterEvents",new Host().field("keyInput",signal(keys)).field("messageReceive",signal(messages)))
            .fn("isKeyDown",a->s.pressed.contains(new Id(owner,str(a[0]))))
            .fn("getKeyName",a->{
                var key=bindings.get(new Id(owner,str(a[0])));
                return key==null?"":key.getTranslatedKeyMessage().getString();
            }).fn("sendToServer",a->{
                if(a.length!=2||send==null||s.connection!=Minecraft.getInstance().getConnection())return false;
                var wire=s.network.encode(owner,a[0],a[1],true);
                if(wire==null||!s.outgoing.take(s.tick))return false;
                send.accept(new ScriptNetwork.Wire(wire));return true;
            }).fn("showActionBar",a->{
                charge(512);
                Minecraft.getInstance().gui.setOverlayMessage(Component.literal(ScriptForms.string(a[0],256)),false);
                return null;
            });
        vm.globals.field("#client",api);
        vm.start(spec.getAsJsonArray("body"));
    }
    private void emit(List<Fn> callbacks,Obj event){
        for(var fn:List.copyOf(callbacks)){
            if(spent>=1000000)break;
            try{vm.invoke(fn,event);}
            catch(RuntimeException e){
                if(errors++<10){System.err.println("[ModLattice] client script error "+vm.path);e.printStackTrace();}
            }finally{spent+=500000-vm.budget;}
        }
    }
}
