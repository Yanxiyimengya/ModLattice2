package org.modlattice.items;

import com.google.gson.*;
import java.util.*;
import java.util.function.Function;
import net.minecraft.core.*;
import net.minecraft.core.registries.*;
import net.minecraft.resources.*;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.*;
import net.minecraft.world.damagesource.DamageSource;
import net.minecraft.world.entity.*;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.phys.*;
import static org.modlattice.items.ScriptVM.*;
import static org.modlattice.items.ScriptInventory.stack;

final class Scripts extends ScriptObjects {
    private static MinecraftServer current;
    private static final List<Scripts> modules=new ArrayList<>();
    private static final Map<UUID,PlayerSnapshot> players=new HashMap<>();
    private static final ArrayDeque<Runnable> deferred=new ArrayDeque<>();
    private static ScriptCommands commands;
    private static int nesting;
    private static long tick;
    record Press(long at,BlockPos pos){}
    private static final Map<UUID,Press> presses=new HashMap<>();
    final Map<String,List<Fn>> handlers=new HashMap<>();
    final Obj system=new Host(),javaApi=new Host();
    record Timer(Fn fn,int period,long due){}
    final LinkedHashMap<Integer,Timer> timers=new LinkedHashMap<>();
    int serial,errors,spent;
    static void stop(MinecraftServer server){
        if(current!=server)return;
        emit("before.shutdown",m->new Event(true));
        ScriptNetwork.stop();
        ScriptForms.pending.clear();ScriptEvents.clear();modules.clear();commands=null;current=null;players.clear();presses.clear();deferred.clear();tick=cost=peak=0;
    }
    private static long cost,peak;
    static void tick(MinecraftServer server){
        if(current!=server){
            if(current!=null)stop(current);
            current=server;
            ScriptNetwork.start();
            commands=new ScriptCommands(server);
            Items.sources.forEach((ns,root)->{
                Map<String,ScriptVM> imports=new HashMap<>();
                if(root.has("scripts"))for(var raw:root.getAsJsonArray("scripts")){
                    try{
                        var data=raw.getAsJsonObject();
                        if(data.has("client")&&data.get("client").getAsBoolean())continue;
                        var m=new Scripts(server,ns,data,imports);
                        imports.put(data.get("path").getAsString().replaceFirst("\\.ts$",".js"),m.vm);
                        modules.add(m);
                    }catch(RuntimeException e){e.printStackTrace();}
                }
            });
            commands.start();
            emit("worldLoad",m->new Event(false));
        }
        if(modules.isEmpty())return;
        commands.refresh();
        long start=Effect.DEBUG?System.nanoTime():0;
        tick++;
        for(var m:modules){m.spent=0;m.system.put("currentTick",(double)tick);m.javaApi.put("currentTick",(double)tick);}
        for(int i=deferred.size();i>0;i--)deferred.removeFirst().run();
        if(listening("playerSpawn","playerJoin","playerLeave","playerDimensionChange","playerGameModeChange","playerHotbarSelectedSlotChange","playerButtonInput"))
            observePlayers(server);
        ScriptForms.sweep(server);ScriptEvents.poll(server);
        for(var m:modules)m.advance();
        if(Effect.DEBUG){
            long ns=System.nanoTime()-start;
            cost+=ns;peak=Math.max(peak,ns);
            if(tick%100==0){
                System.out.println("[MLPERF] "+tick+" "+cost/100000+" "+peak/1000+" "+modules.size());
                cost=peak=0;
            }
        }
    }
    static boolean activeLevel(ServerLevel level){
        return current!=null&&current==level.getServer()&&current.isSameThread();
    }
    static void deferPlacement(Runnable task){if(deferred.size()<4096)later(task);}
    static boolean listening(String... keys){
        for(var m:modules)for(var key:keys){
            var list=m.handlers.get(key);if(list!=null&&!list.isEmpty())return true;
        }
        return false;
    }
    static void later(Runnable action){
        if(deferred.size()>=4096)throw limit();deferred.add(action);
    }
    record PlayerSnapshot(ServerPlayer player,ServerLevel level,Vec3 location,String gameMode,int slot,net.minecraft.world.entity.player.Input input){}
    private static void button(ServerPlayer p,String name,boolean pressed){
        emit("playerButtonInput",m->new Event(false).field("player",m.entity(p)).field("button",name)
            .field("newButtonState",pressed?"Pressed":"Released"));
    }
    static void observePlayers(MinecraftServer server){
        var left=new HashSet<>(players.keySet());
        for(var p:List.copyOf(server.getPlayerList().getPlayers())){
            left.remove(p.getUUID());
            var now=new PlayerSnapshot(p,p.serverLevel(),p.position(),mode(p),p.getInventory().selected,p.getLastClientInput());
            var old=players.put(p.getUUID(),now);
            if(old==null)emit("playerJoin",m->identity(p));
            if(old==null||old.player!=p)emit("playerSpawn",m->new Event(false).field("player",m.entity(p)).field("initialSpawn",old==null));
            if(old==null)continue;
            if(old.player==p&&listening("playerButtonInput")){
                if(old.input.jump()!=now.input.jump())button(p,"Jump",now.input.jump());
                if(old.input.shift()!=now.input.shift())button(p,"Sneak",now.input.shift());
            }
            if(old.level!=now.level)emit("playerDimensionChange",m->new Event(false).field("player",m.entity(p))
                .field("fromDimension",m.dimension(old.level)).field("toDimension",m.dimension(now.level))
                .field("fromLocation",point(old.location)).field("toLocation",point(now.location)));
            if(old.slot!=now.slot)emit("playerHotbarSelectedSlotChange",m->new Event(false).field("player",m.entity(p))
                .field("previousSlotSelected",(double)old.slot).field("newSlotSelected",(double)now.slot).field("itemStack",stack(p.getMainHandItem())));
            if(!old.gameMode.equals(now.gameMode))emit("playerGameModeChange",m->new Event(false).field("player",m.entity(p))
                .field("fromGameMode",old.gameMode).field("toGameMode",now.gameMode));
        }
        for(UUID id:left){presses.remove(id);var p=players.remove(id).player;emit("playerLeave",m->identity(p));}
    }
    static Obj identity(ServerPlayer p){return new Event(false).field("playerId",p.getStringUUID()).field("playerName",name(p));}
    static final class Event extends Host {
        Event(boolean before){if(before)field("cancel",false);}
        @Override void write(String k,Object v){
            if(k.equals("cancel")&&containsKey(k)&&restricted>0)put(k,truth(v));
            else super.write(k,v);
        }
    }
    static boolean emit(String key,Function<Scripts,Obj> build){
        if(current==null||!current.isSameThread()||nesting>=12)return false;
        boolean before=key.startsWith("before."),cancel=false;
        nesting++;
        if(before)restricted++;
        try{
            for(var m:modules){
                var fns=m.handlers.get(key);
                if(fns==null||fns.isEmpty())continue;
                try{
                    var event=build.apply(m);
                    for(var fn:List.copyOf(fns))m.invoke(fn,event);
                    cancel|=truth(event.get("cancel"));
                }catch(RuntimeException e){m.error(e);}
            }
        }finally{if(before)restricted--;nesting--;}
        return cancel;
    }
    private record ButtonFilter(Fn fn,Set<String> buttons,String state) implements Fn {
        public Object call(Object... args){
            var e=(Obj)args[0];
            return (buttons==null||buttons.contains(e.get("button")))&&(state==null||state.equals(e.get("newButtonState")))?fn.call(args):null;
        }
    }
    Obj signals(String prefix,String keys){
        Obj signals=new Signals();
        for(String k:keys.split(" ")){
            var list=new ArrayList<Fn>();handlers.put(prefix+k,list);
            signals.field(k,new Host().fn("subscribe",a->{
                if(list.size()>=128)throw limit();
                if(a.length<1||a.length>(k.equals("playerButtonInput")?2:1)||!(a[0] instanceof Fn f))
                    throw new IllegalArgumentException("Expected a callback");
                if(a.length==2&&a[1]!=null){
                    var opts=options(a,1);check(opts,"buttons","state");
                    Set<String> buttons=null;
                    if(opts.get("buttons")!=null){
                        if(!(opts.get("buttons") instanceof List<?> values)||values.size()>2)
                            throw new IllegalArgumentException("Expected input buttons");
                        buttons=new HashSet<>();
                        for(var v:values){
                            if(!"Jump".equals(v)&&!"Sneak".equals(v))throw new IllegalArgumentException("Invalid button");
                            buttons.add((String)v);
                        }
                    }
                    String state=(String)opts.get("state");
                    if(state!=null&&!state.equals("Pressed")&&!state.equals("Released"))throw new IllegalArgumentException("Invalid button state");
                    list.add(new ButtonFilter(f,buttons,state));
                }else list.add(f);
                return f;
            }).fn("unsubscribe",a->{
                for(var it=list.iterator();it.hasNext();){
                    var next=it.next();
                    if(next==a[0]||next instanceof ButtonFilter b&&b.fn==a[0]){it.remove();break;}
                }
                return a[0];
            }));
        }
        return signals;
    }
    static Obj constants(String keys,String prefix,boolean lower){
        Obj out=new Host();
        for(var key:keys.split(" "))out.field(key,prefix+(lower?key.toLowerCase(Locale.ROOT):key));
        return out;
    }
    Scripts(MinecraftServer server,String ns,JsonObject module,Map<String,ScriptVM> imports){
        super(server,ns,module.get("path").getAsString());
        vm.imports.putAll(imports);
        var overworld=server.overworld();
        Obj world=new Host().field("afterEvents",signals("","worldLoad itemCompleteUse itemUse playerInteractWithBlock playerInteractWithEntity playerPlaceBlock playerBreakBlock playerJoin playerLeave playerSpawn playerDimensionChange playerHotbarSelectedSlotChange playerGameModeChange entitySpawn entityRemove entityHurt entityDie entityHitEntity entityHealthChanged entityHeal entityStartSneaking entityStopSneaking entityLoad playerInventoryItemChange weatherChange effectAdd entityTamed itemStartUse itemStopUse itemReleaseUse leverAction buttonPush playerStartBreakingBlock entityHitBlock playerSwingStart explosion blockExplode projectileHitBlock projectileHitEntity playerButtonInput"))
            .field("beforeEvents",signals("before.","playerBreakBlock itemUse playerInteractWithBlock playerInteractWithEntity entityHurt entityRemove playerLeave explosion"))
            .field("scoreboard",ScriptState.scoreboard(server.getScoreboard())).field("seed",(double)overworld.getSeed())
            .fn("getMoonPhase",a->(double)Math.floorMod(Math.floorDiv(overworld.getDayTime(),24000),8))
            .fn("getDifficulty",a->title(server.getWorldData().getDifficulty().getKey()))
            .fn("setDifficulty",a->{server.setDifficulty(net.minecraft.world.Difficulty.valueOf(str(a[0]).toUpperCase(Locale.ROOT)),false);return null;})
            .fn("setAbsoluteTime",a->{double t=num(a[0]);if(t<0||t>9007199254740991d||t!=(long)t)throw new IllegalArgumentException("Invalid time");overworld.setDayTime((long)t);return null;})
            .fn("getDay",a->(double)Math.floorDiv(overworld.getDayTime(),24000))
            .fn("getAbsoluteTime",a->(double)overworld.getDayTime())
            .fn("getTimeOfDay",a->(double)Math.floorMod(overworld.getDayTime(),24000))
            .fn("setTimeOfDay",a->{overworld.setDayTime(Math.floorDiv(overworld.getDayTime(),24000)*24000+integer(a[0],0,23999));return null;})
            .fn("getDefaultSpawnLocation",a->point(overworld.getSharedSpawnPos()))
            .fn("setDefaultSpawnLocation",a->{var p=BlockPos.containing(vector(a[0]));if(!overworld.isInWorldBounds(p))throw new IllegalArgumentException("Invalid spawn");overworld.setDefaultSpawnPos(p,0);return null;})
            .fn("getDimension",a->dimension(Objects.requireNonNull(server.getLevel(ResourceKey.create(Registries.DIMENSION,dimensionId(a[0]))))))
            .fn("getAllPlayers",a->query(null,new Obj(),true)).fn("getPlayers",a->query(null,options(a,0),true))
            .fn("getEntity",a->{UUID uuid;try{uuid=UUID.fromString(str(a[0]));}catch(IllegalArgumentException ex){return null;}
                for(var l:server.getAllLevels()){var e=l.getEntity(uuid);if(e!=null)return entity(e);}return null;})
            .fn("sendMessage",a->{server.getPlayerList().broadcastSystemMessage(text(a[0]),false);return null;});
        state.bind(world,"world");
        system.field("currentTick",0d).field("isEditorWorld",false)
            .field("beforeEvents",signals("before.","shutdown startup")).field("afterEvents",signals("","scriptEventReceive"))
            .fn("sendScriptEvent",a->{
                String key=str(a[0]),message=str(a[1]);
                if(!key.contains(":")||message.length()>2048)throw new IllegalArgumentException("Invalid script event");
                later(()->emit("scriptEventReceive",m->new Event(false).field("id",key).field("message",message)));return null;
            }).fn("runInterval",a->schedule(a,true)).fn("runTimeout",a->schedule(a,false))
            .fn("runJob",a->vm.async.job(a[0])).fn("clearJob",a->{vm.async.jobs.remove(integer(a[0],1,Integer.MAX_VALUE));return null;})
            .fn("waitTicks",a->vm.async.waitTicks(a,v->schedule(v,false)))
            .fn("run",a->schedule(a,false)).fn("clearRun",a->{timers.remove((int)num(a[0]));return null;});
        javaApi.field("currentTick",0d).field("loader",module.has("loader")?module.get("loader").getAsString():"unknown")
            .fn("getOnlinePlayer",a->entity(server.getPlayerList().getPlayerByName(str(a[0]))))
            .fn("getDimensions",a->{var list=new ArrayList<Obj>();for(var l:server.getAllLevels())list.add(dimension(l));return list;});
        ScriptNetwork.install(this);
        vm.globals.field("world",world).field("system",system).field("#java",javaApi).field("#blockEntities",BlockStorage.api())
            .field("ButtonState",constants("Pressed Released","",false)).field("InputButton",constants("Jump Sneak","",false))
            .field("EntityDamageCause",constants("entityAttack entityExplosion magic fall fire drowning lava projectile fireTick lightning void freezing blockExplosion","",false))
            .field("EntityComponentTypes",componentTypes())
            .field("Direction",constants("Up Down North South East West","",false))
            .field("PlayerInventoryType",constants("Hotbar Inventory","",false))
            .field("EntitySwingSource",constants("Attack Build DropItem Event Interact Mine None ThrowItem UseItem","",false))
            .field("EntityHealCause",constants("Heal Regeneration SelfHeal TotemOfUndying","",false))
            .field("EquipmentSlot",constants("Chest Feet Head Legs Mainhand Offhand","",false))
            .field("GameMode",constants("Adventure Creative Spectator Survival","",false))
            .field("Difficulty",constants("Easy Hard Normal Peaceful","",false))
            .field("WeatherType",constants("Clear Rain Thunder","",false))
            .field("MoonPhase",new Host().field("FullMoon",0d).field("WaningGibbous",1d).field("FirstQuarter",2d).field("WaningCrescent",3d)
                .field("NewMoon",4d).field("WaxingCrescent",5d).field("LastQuarter",6d).field("WaxingGibbous",7d))
            .field("BlockPermutation",new Host().fn("resolve",a->new Permutation(resolve(a))))
            .fn("ItemStack",a->{var item=new ItemStack(BuiltInRegistries.ITEM.getOptional(id(a[0])).orElseThrow());
                if(a.length>1)item.setCount(Math.min(integer(a[1],1,255),item.getMaxStackSize()));return stack(item);});
        ScriptCommands.install(vm);
        ScriptForms.install(vm);
        vm.start(module.getAsJsonArray("body"));
        System.out.println("[ModLattice] Loaded "+vm.path);
    }
    double schedule(Object[] args,boolean repeat){
        if(timers.size()>=512)throw limit();
        int delay=args.length>1?Math.max(1,integer(args[1],0,Integer.MAX_VALUE)):1;
        timers.put(++serial,new Timer((Fn)args[0],repeat?delay:0,tick+delay));return serial;
    }
    void advance(){
        if(timers.isEmpty()&&vm.async.ready.isEmpty()&&vm.async.jobs.isEmpty())return;
        for(int key:List.copyOf(timers.keySet())){
            if(spent>=1000000)return; // Leave due timers, including waitTicks, pending.
            Timer t=timers.get(key);if(t==null||t.due>tick)continue;
            if(t.period==0)timers.remove(key);else timers.putLast(key,new Timer(t.fn,t.period,tick+t.period));
            invoke(t.fn);
        }
        vm.async.advance(fn->invoke(fn),()->spent<1000000);
    }
    void error(RuntimeException e){if(errors++<10){
        System.err.println("[ModLattice] script error "+vm.path+" tick="+tick+" "+e.getClass().getSimpleName());
        e.printStackTrace();
    }}
    boolean running;
    Object call(Fn f,Object... args){
        if(spent>=1000000)throw limit();
        if(running)return f.call(args);
        running=true;
        try{return vm.invoke(f,args);}
        finally{spent+=500000-vm.budget;running=false;}
    }
    void invoke(Fn f,Object... args){
        if(spent>=1000000){if(errors++<10)System.err.println("[ModLattice] Per-tick budget exceeded "+vm.path);return;}
        try{call(f,args);}catch(RuntimeException e){error(e);}
    }
    static boolean use(ServerPlayer p,ItemStack item){
        if(item.isEmpty()||p.isSpectator())return false;
        Function<Scripts,Obj> data=m->new Event(restricted>0).field("source",m.entity(p)).field("itemStack",stack(item));
        if(emit("before.itemUse",data))return true;
        emit("itemUse",data);return false;
    }
    static boolean interact(ServerPlayer p,BlockHitResult hit,ItemStack hand){
        ScriptEvents.redstone(p,hit.getBlockPos().immutable());
        if(!listening("before.playerInteractWithBlock","playerInteractWithBlock"))return false;
        var pos=hit.getBlockPos();
        var previous=presses.put(p.getUUID(),new Press(tick,pos.immutable()));
        boolean first=previous==null||tick-previous.at>5||!pos.equals(previous.pos);
        if(presses.size()>4096)presses.clear();
        String dir=hit.getDirection().getName();
        Function<Scripts,Obj> data=m->new Event(restricted>0).field("player",m.entity(p)).field("block",m.block(p.serverLevel(),pos)).field("dimension",m.dimension(p.serverLevel()))
            .field("itemStack",stack(hand)).field("blockFace",Character.toUpperCase(dir.charAt(0))+dir.substring(1))
            .field("faceLocation",point(hit.getLocation().subtract(Vec3.atLowerCornerOf(pos)))).field("isFirstEvent",first);
        if(emit("before.playerInteractWithBlock",data))return true;
        emit("playerInteractWithBlock",data);return false;
    }
    static boolean target(ServerPlayer p,Entity target,ItemStack hand){
        if(p.isSpectator())return false;
        Function<Scripts,Obj> data=m->new Event(restricted>0).field("player",m.entity(p)).field("target",m.entity(target)).field("itemStack",stack(hand));
        if(emit("before.playerInteractWithEntity",data))return true;
        emit("playerInteractWithEntity",data);return false;
    }
    static void consume(ServerPlayer p,ItemStack stack){
        emit("itemCompleteUse",m->new Event(false).field("source",m.entity(p)).field("itemStack",stack(stack)));
    }
    static void place(ServerPlayer player,BlockPos pos){
        emit("playerPlaceBlock",m->new Event(false).field("player",m.entity(player)).field("block",m.block(player.serverLevel(),pos)).field("dimension",m.dimension(player.serverLevel())));
    }
    static boolean destroy(ServerPlayer p,BlockPos pos,BlockState old){
        var level=p.serverLevel();
        if(emit("before.playerBreakBlock",m->new Event(true).field("player",m.entity(p)).field("block",m.block(level,pos)).field("dimension",m.dimension(level))
            .field("itemStack",stack(p.getMainHandItem()))))return true;
        if(listening("playerBreakBlock")&&deferred.size()<4096){
            var before=p.getMainHandItem().copy();var key=pos.immutable();
            later(()->{
                if(valid(level,key)&&level.getBlockState(key)!=old)emit("playerBreakBlock",m->new Event(false).field("player",m.entity(p))
                    .field("block",m.block(level,key)).field("dimension",m.dimension(level)).field("brokenBlockPermutation",new Permutation(old))
                    .field("itemStackBeforeBreak",stack(before)).field("itemStackAfterBreak",stack(p.getMainHandItem())));
            });
        }
        return false;
    }
    static void loaded(Entity e){
        if(e.level() instanceof ServerLevel&&listening("entitySpawn","entityLoad")&&deferred.size()<4096)
            later(()->{if(!e.isRemoved()){
                emit("entityLoad",m->new Event(false).field("entity",m.entity(e)));
                emit("entitySpawn",m->new Event(false).field("entity",m.entity(e)));
            }});
    }
    static void unloaded(Entity e){
        if(e.level() instanceof ServerLevel){
            emit("before.entityRemove",m->new Event(false).field("removedEntity",m.entity(e)));
            if(e instanceof ServerPlayer p&&p.hasDisconnected())emit("before.playerLeave",m->new Event(false).field("player",m.entity(p)));
        }
        if(e.level() instanceof ServerLevel)emit("entityRemove",m->new Event(false).field("removedEntityId",e.getStringUUID()).field("typeId",typeId(e)));
    }
    Obj source(DamageSource src){
        String cause=switch(src.getMsgId()){
            case "player","mob","mob_attack"->"entityAttack";case "drown"->"drowning";case "inFire"->"fire";
            case "onFire"->"fireTick";case "explosion","explosion.player"->src.getEntity()==null?"blockExplosion":"entityExplosion";
            case "arrow","thrown","trident"->"projectile";case "lightningBolt"->"lightning";case "outOfWorld"->"void";
            case "freeze"->"freezing";default->src.getMsgId();
        };
        return new Host().field("cause",cause).field("damagingEntity",entity(src.getEntity()))
            .field("damagingProjectile",src.getDirectEntity()!=src.getEntity()?entity(src.getDirectEntity()):null);
    }
    static boolean hurt(LivingEntity e,DamageSource src,float damage,boolean before){
        if(!(e.level() instanceof ServerLevel))return false;
        boolean cancel=emit(before?"before.entityHurt":"entityHurt",m->new Event(before).field("hurtEntity",m.entity(e))
            .field("damage",(double)damage).field("damageSource",m.source(src)));
        if(!before&&src.getDirectEntity() instanceof LivingEntity attacker)
            emit("entityHitEntity",m->new Event(false).field("damagingEntity",m.entity(attacker)).field("hitEntity",m.entity(e)));
        return cancel;
    }
    static void death(LivingEntity e,DamageSource src){
        if(e.level() instanceof ServerLevel)emit("entityDie",m->new Event(false).field("deadEntity",m.entity(e)).field("damageSource",m.source(src)));
    }
}
