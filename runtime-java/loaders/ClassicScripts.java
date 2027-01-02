package org.modlattice.portable;

import java.util.*;
import com.google.gson.*;
import net.minecraft.entity.player.EntityPlayerMP;
import net.minecraft.server.MinecraftServer;
import net.minecraft.util.text.TextComponentString; // @..12
import net.minecraft.util.text.TextComponentString; // @13..
import net.minecraft.command.*;
import net.minecraftforge.fml.common.gameevent.TickEvent;
import net.minecraftforge.fml.common.eventhandler.SubscribeEvent; // @..12
import net.minecraftforge.fml.common.event.FMLServerStartingEvent; // @..12
import net.minecraftforge.eventbus.api.SubscribeEvent; // @13..
import net.minecraftforge.fml.event.server.FMLServerStartingEvent; // @13..
import static org.modlattice.portable.ScriptVM.*;

// 1.12/1.13 server bindings. A server instance owns all heaps, timers and player state.
public final class ClassicScripts {
    private static ClassicScripts active;
    private MinecraftServer server;
    private ClassicWorld worlds;
    private int tick;
    private final List<Module> modules=new ArrayList<>();
    private final Map<UUID,EntityPlayerMP> players=new HashMap<>();
    private final Map<Object,ScriptProtocol.Window> incoming=new WeakHashMap<>(),outgoing=new WeakHashMap<>();
    private final ScriptProtocol protocol=new ScriptProtocol(Collections.singletonMap(ForgeContent.MOD,ForgeContent.root));
    static void start(FMLServerStartingEvent e){
        ClassicScripts state=active=new ClassicScripts();
        state.server=e.getServer();
        if(!ForgeContent.root.has("scripts"))return;
        state.worlds=new ClassicWorld(state.server,p->state.new Player(p));
        Map<String,ScriptVM> imports=new HashMap<>();
        for(JsonElement row:ForgeContent.root.getAsJsonArray("scripts")){
            JsonObject spec=row.getAsJsonObject();
            if(spec.has("client")&&spec.get("client").getAsBoolean())continue;
            String path=spec.get("path").getAsString();
            Module m=state.new Module(path,spec,imports);
            imports.put(path.replaceFirst("\\.ts$",".js"),m.vm);
            state.modules.add(m);
        }
        for(Module m:state.modules)m.startup(e);
    }
    static void stop(){
        if(active!=null)for(Module m:active.modules)m.emit("shutdown",new Host());
        active=null;
    }
    private boolean online(EntityPlayerMP p){
        return p!=null&&server.getPlayerList().getPlayerByUUID(p.getUniqueID())==p;
    }
    static void receive(EntityPlayerMP p,ScriptProtocol.Packet packet){
        ClassicScripts s=active;
        if(s==null||!s.online(p)||!s.incoming.computeIfAbsent(p.connection,k->new ScriptProtocol.Window()).take(s.tick))return;
        Obj data=s.protocol.decode(packet,true);
        if(data!=null)for(Module m:s.modules)m.emit("messageReceive",ScriptProtocol.event(packet,data).field("player",s.new Player(p)));
    }
    private final class Player extends Host {
        final EntityPlayerMP entity;
        Player(EntityPlayerMP p){
            entity=p;
            field("id",p.getUniqueID().toString()).field("typeId","minecraft:player")
                .field("name",p.getName()).field("nameTag",p.getName())
                .fn("getTags",a->new ArrayList<>(p.getTags()))
                .fn("addTag",a->online(p)&&p.addTag(tag(a)))
                .fn("removeTag",a->online(p)&&p.removeTag(tag(a)))
                .fn("hasTag",a->p.getTags().contains(tag(a)))
                .fn("sendMessage",a->{if(online(p))send(p,a);return null;});
        }
        @Override Object read(String k){
            switch(k){
                case "location":return new Obj().field("x",entity.posX).field("y",entity.posY).field("z",entity.posZ);
                case "isValid":return online(entity);
                case "dimension":return worlds.at(entity.getServerWorld());
                case "isOnGround":return entity.onGround;
                case "isInWater":return entity.isInWater();
                case "isSneaking":return entity.isSneaking();
                case "isSprinting":return entity.isSprinting();
                case "isFalling":return !entity.onGround&&entity.motionY<0;
                case "selectedSlotIndex":return (double)entity.inventory.currentItem;
                case "level":return (double)entity.experienceLevel;
                default:return super.read(k);
            }
        }
        @Override boolean isInstance(String type){return type.equals("Entity")||type.equals("Player");}
        private String tag(Object[] a){String t=str(a[0]);if(t.length()>256)throw limit();return t;}
    }
    static void send(EntityPlayerMP p,Object[] args){
        String text=str(args[0]);if(text.length()>2048)throw limit();
        charge(512);p.sendMessage(new TextComponentString(text));
    }
    @SubscribeEvent public void tick(TickEvent.ServerTickEvent e){
        if(e.phase==TickEvent.Phase.END&&active!=null)active.step();
    }
    private void step(){
        tick++;
        for(Module m:modules){m.spent=0;m.system.put("currentTick",(double)tick);m.javaApi.put("currentTick",(double)tick);}
        if(tick==1)for(Module m:modules)m.emit("worldLoad",new Host());
        for(EntityPlayerMP p:new ArrayList<>(server.getPlayerList().getPlayers())){
            EntityPlayerMP old=players.put(p.getUniqueID(),p);
            if(old==p)continue;
            for(Module m:modules){
                if(old==null)m.emit("playerJoin",new Host().field("playerId",p.getUniqueID().toString()).field("playerName",p.getName()));
                m.emit("playerSpawn",new Host().field("player",new Player(p)).field("initialSpawn",old==null));
            }
        }
        for(EntityPlayerMP p:new ArrayList<>(players.values()))if(!online(p)){
            players.remove(p.getUniqueID());
            for(Module m:modules)m.emit("playerLeave",new Host().field("playerId",p.getUniqueID().toString()).field("playerName",p.getName()));
        }
        for(Module m:modules)m.advance();
    }
    private final class Module {
        final ScriptVM vm;
        final Obj system=new Host(),javaApi=new Host();
        final Map<String,List<Fn>> handlers=new LinkedHashMap<>();
        private record Timer(Fn fn,int period,long due){}
        final Map<Integer,Timer> timers=new LinkedHashMap<>();
        int serial,spent,errors;
        Obj signals(String names){
            Obj group=new Host();
            for(String key:names.split(" ")){
                List<Fn> callbacks=handlers.computeIfAbsent(key,k->new ArrayList<>());
                group.field(key,new Host().fn("subscribe",a->{
                    if(callbacks.size()>=128)throw limit();
                    Fn fn=(Fn)a[0];callbacks.add(fn);return fn;
                }).fn("unsubscribe",a->{callbacks.remove(a[0]);return null;}));
            }
            return group;
        }
        void emit(String key,Obj event){
            for(Fn fn:new ArrayList<>(handlers.get(key)))invoke(fn,event);
        }
        Module(String path,JsonObject spec,Map<String,ScriptVM> imports){
            vm=new ScriptVM(ForgeContent.MOD+"/"+path);
            vm.imports.putAll(imports);
            Obj world=new Host().field("afterEvents",signals("worldLoad playerJoin playerSpawn playerLeave"))
                .fn("getAllPlayers",a->server.getPlayerList().getPlayers().stream().map(Player::new).toList())
                .fn("getPlayers",a->{if(a.length>0)throw new IllegalArgumentException("Player filters require 1.14.4+");
                    return server.getPlayerList().getPlayers().stream().map(Player::new).toList();})
                .fn("sendMessage",a->{for(EntityPlayerMP p:server.getPlayerList().getPlayers())send(p,a);return null;});
            system.field("currentTick",0d).field("isEditorWorld",false).field("beforeEvents",signals("startup shutdown"))
                .fn("runInterval",a->schedule(a,true)).fn("runTimeout",a->schedule(a,false))
                .fn("runJob",a->vm.async.job(a[0])).fn("clearJob",a->{vm.async.jobs.remove((int)num(a[0]));return null;})
                .fn("waitTicks",a->vm.async.waitTicks(a,v->schedule(v,false)))
                .fn("run",a->schedule(a,false)).fn("clearRun",a->{timers.remove((int)num(a[0]));return null;});
            javaApi.field("loader","forge").field("currentTick",0d).field("afterEvents",signals("messageReceive"))
                .fn("getOnlinePlayer",a->{
                    String name=str(a[0]);
                    for(EntityPlayerMP p:server.getPlayerList().getPlayers())
                        if(p.getName().equalsIgnoreCase(name))return new Player(p);
                    return null;
                })
                .fn("sendToPlayer",a->{
                    if(a.length!=3||!(a[0] instanceof Player view)||!online(view.entity))return false;
                    ScriptProtocol.Packet packet=protocol.encode(ForgeContent.MOD,a[1],a[2],false);
                    if(packet==null||!outgoing.computeIfAbsent(view.entity.connection,k->new ScriptProtocol.Window()).take(tick))return false;
                    ScriptNetwork.send(view.entity,packet);return true;
                });
            worlds.bind(world,javaApi);
            vm.globals.field("system",system).field("world",world).field("#java",javaApi).field("#blockEntities",BlockStorage.api())
                .field("CommandPermissionLevel",new Host().field("Any",0d).field("GameDirectors",1d))
                .field("CustomCommandStatus",new Host().field("Success",0d).field("Failure",1d));
            vm.start(spec.getAsJsonArray("body"));
        }
        private boolean starting;
        void startup(FMLServerStartingEvent event){
            starting=true;
            try{emit("startup",new Host().field("customCommandRegistry",new Host().fn("registerCommand",a->{
                if(!starting)throw new IllegalStateException("Registration closed");
                Obj spec=(Obj)a[0];Fn fn=(Fn)a[1];
                String name=str(spec.get("name"));
                if(!name.matches(ForgeContent.MOD+":[a-z][a-z0-9_]{0,47}")||spec.containsKey("mandatoryParameters")||spec.containsKey("optionalParameters"))
                    throw new IllegalArgumentException("Expected a project command without parameters");
                Object level=spec.get("permissionLevel");
                if(!(level instanceof Number)||num(level)!=0&&num(level)!=1)throw new IllegalArgumentException("Unsupported command permission");
                int permission=num(level)==0?0:2;
                boolean cheats=!Boolean.FALSE.equals(spec.get("cheatsRequired"));
                String help=str(spec.get("description"));
                event.registerServerCommand(new CommandBase(){ // @..12
                    public String getName(){return name;} // @..12
                    public String getUsage(ICommandSender sender){return help;} // @..12
                    public int getRequiredPermissionLevel(){return permission;} // @..12
                    public boolean checkPermission(MinecraftServer s,ICommandSender sender){ // @..12
                        if(cheats&&!s.isDedicatedServer()&&!s.getWorld(0).getWorldInfo().areCommandsAllowed())return false; // @..12
                        return permission==0||super.checkPermission(s,sender); // @..12
                    } // @..12
                    public void execute(MinecraftServer s,ICommandSender sender,String[] args){ // @..12
                        if(args.length==0)command(fn,sender); // @..12
                    } // @..12
                }); // @..12
                event.getCommandDispatcher().register(Commands.literal(name).requires(s->s.hasPermissionLevel(permission)&&(!cheats||server.isDedicatedServer()||server.getWorld(net.minecraft.world.dimension.DimensionType.OVERWORLD).getWorldInfo().areCommandsAllowed())).executes(ctx-> // @13..
                    command(fn,ctx.getSource().getEntity()))); // @13..
                return null;
            })));}finally{starting=false;}
        }
        int command(Fn fn,Object source){
            try{
                Obj origin=new Host().field("sourceType",source instanceof EntityPlayerMP?"Entity":"Server")
                    .field("sourceEntity",source instanceof EntityPlayerMP player?new Player(player):null);
                Object result=call(fn,origin);
                return result instanceof Obj obj&&Double.valueOf(1).equals(obj.get("status"))?0:1;
            }catch(RuntimeException e){error(e);return 0;}
        }
        // SHARED_TIMERS
    }
}
