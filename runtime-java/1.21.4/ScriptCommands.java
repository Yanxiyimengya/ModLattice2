package org.modlattice.items;

import java.util.*;
import com.mojang.brigadier.arguments.*;
import com.mojang.brigadier.builder.ArgumentBuilder;
import com.mojang.brigadier.context.CommandContext;
import com.mojang.brigadier.exceptions.*;
import net.minecraft.commands.*;
import net.minecraft.commands.arguments.EntityArgument;
import net.minecraft.commands.arguments.ResourceLocationArgument;
import net.minecraft.commands.arguments.coordinates.Vec3Argument;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.core.BlockPos;
import net.minecraft.network.chat.Component;
import net.minecraft.server.MinecraftServer;
import net.minecraft.world.level.block.entity.CommandBlockEntity;
import static org.modlattice.items.ScriptVM.*;
import static org.modlattice.items.ScriptObjects.*;

// One registry per logical server. Keep parsed command schemas and callbacks
// across data pack reloads, never retain the old dispatcher or an old world.
final class ScriptCommands {
    private final MinecraftServer server;
    private final Map<String,List<String>> enums=new LinkedHashMap<>();
    private final Map<String,Definition> commands=new LinkedHashMap<>();
    private boolean registering;
    private Commands bound;
    ScriptCommands(MinecraftServer server){this.server=server;}

    enum Kind { Boolean, Integer, Float, String, Enum, Location, EntitySelector, PlayerSelector, BlockType, ItemType, EntityType }
    record Param(String name,Kind kind,List<String> choices){}
    record Definition(String name,Scripts module,Fn callback,int permission,boolean cheats,int required,List<Param> args){}
    static void install(ScriptVM vm){
        Obj types=new Host();
        for(var kind:Kind.values())types.field(kind.name(),kind.name());
        vm.globals.field("CommandPermissionLevel",new Host().field("Any",0d).field("GameDirectors",1d)
            .field("Admin",2d).field("Host",3d).field("Owner",4d))
            .field("CustomCommandStatus",new Host().field("Success",0d).field("Failure",1d))
            .field("CustomCommandSource",Scripts.constants("Block Entity NPCDialogue Server","",false))
            .field("CustomCommandParamType",types);
    }
    void start(){
        registering=true;
        try{
            Scripts.emit("before.startup",m->new Scripts.Event(false).field("customCommandRegistry",
                new Host().fn("registerEnum",a->{registerEnum(a);return null;})
                    .fn("registerCommand",a->{register(m,a);return null;})));
        }finally{registering=false;}
        refresh();
    }
    private static void require(boolean ok,String reason){
        if(!ok)throw new IllegalArgumentException(reason);
    }
    private static String name(Object raw){
        require(raw instanceof String s&&s.length()<=96&&s.matches("[a-z][a-z0-9_.-]*:[a-z][a-z0-9_.-]*")
            &&!s.startsWith("minecraft:"),"Expected a non-reserved namespace:name");
        return (String)raw;
    }
    private void registerEnum(Object[] a){
        require(registering&&a.length==2&&enums.size()<128,"Enums are registered during startup only (limit 128)");
        var key=name(a[0]);
        require(!enums.containsKey(key)&&a[1] instanceof List<?>,"Duplicate or invalid enum "+key);
        var values=(List<?>)a[1];
        require(!values.isEmpty()&&values.size()<=128,"Expected 1 to 128 enum values");
        var options=new LinkedHashSet<String>();
        for(var value:values)require(value instanceof String s&&s.matches("[a-zA-Z0-9_.+-]{1,64}")&&options.add(s),"Invalid enum value");
        enums.put(key,List.copyOf(options));
    }
    private void parameters(Object value,List<Param> args){
        if(value==null)return;
        require(value instanceof List<?> list&&list.size()+args.size()<=8,"Expected at most 8 command parameters");
        for(var entry:(List<?>)value){
            require(entry instanceof Obj,"Expected command parameter");
            var param=(Obj)entry;
            check(param,"name","type");
            var kind=Kind.valueOf(str(param.get("type")));
            var key=kind==Kind.Enum?name(param.get("name")):str(param.get("name"));
            require(param.get("name") instanceof String&&(kind==Kind.Enum||key.matches("[a-zA-Z_][a-zA-Z0-9_.-]{0,63}"))
                &&args.stream().noneMatch(p->p.name.equals(key)),"Invalid or duplicate command parameter "+key);
            var choices=kind==Kind.Enum?enums.get(key):null;
            require(kind!=Kind.Enum||choices!=null,"Unknown command enum "+key);
            args.add(new Param(key,kind,choices));
        }
    }
    private void register(Scripts module,Object[] a){
        require(registering&&commands.size()<128,"Commands are registered during startup only (limit 128)");
        require(a.length==2&&a[0] instanceof Obj&&a[1] instanceof Fn,"Expected command definition and callback");
        var spec=(Obj)a[0];
        check(spec,"name","description","permissionLevel","cheatsRequired","mandatoryParameters","optionalParameters");
        var key=name(spec.get("name"));
        require(!commands.containsKey(key),"Duplicate command "+key);
        require(spec.get("description") instanceof String s&&!s.isBlank()&&s.length()<=512,"Expected command description");
        require(spec.get("permissionLevel") instanceof Number,"Missing command permissionLevel");
        int permission=integer(spec.get("permissionLevel"),0,4);
        var cheats=spec.getOrDefault("cheatsRequired",true);
        require(cheats instanceof Boolean,"Invalid cheatsRequired");
        var args=new ArrayList<Param>();
        parameters(spec.get("mandatoryParameters"),args);
        int required=args.size();
        parameters(spec.get("optionalParameters"),args);
        commands.put(key,new Definition(key,module,(Fn)a[1],permission,(boolean)cheats,required,List.copyOf(args)));
    }
    void refresh(){
        if(commands.isEmpty()||bound==server.getCommands())return;
        bound=server.getCommands();
        var root=bound.getDispatcher().getRoot();
        Map<String,Integer> counts=new HashMap<>();
        for(var d:commands.values())counts.merge(shortName(d),1,Integer::sum);
        for(var d:commands.values()){
            if(root.getChild(d.name)!=null){
                System.err.println("[ModLattice] command already registered: "+d.name);
                continue;
            }
            var alias=shortName(d);
            bind(d,d.name);
            if(counts.get(alias)==1&&root.getChild(alias)==null)bind(d,alias);
        }
        for(var player:server.getPlayerList().getPlayers())bound.sendCommands(player);
    }
    static String shortName(Definition d){return d.name.substring(d.name.indexOf(':')+1);}
    private boolean permitted(Definition d,CommandSourceStack s){
        if(s.getServer()!=server)return false;
        if(d.cheats&&!server.isDedicatedServer()&&!server.getWorldData().isAllowCommands()
            &&!server.getPlayerList().isAllowCommandsForAllPlayers())return false;
        // Check the actual command source, not only the entity selected by /execute as.
        var p=s.getPlayer();
        boolean direct=p!=null&&s.withSource(p.commandSource())==s;
        boolean console=server.isDedicatedServer()&&s.withSource(server)==s;
        return switch(d.permission){
            case 0->true;
            case 1->s.hasPermission(2);
            case 2->s.hasPermission(2)&&(console||direct);
            case 3->direct&&server.isSingleplayerOwner(p.getGameProfile());
            case 4->console&&s.hasPermission(4);
            default->false;
        };
    }
    private void bind(Definition d,String root){
        var literal=Commands.literal(root).requires(s->permitted(d,s));
        if(d.required==0)literal.executes(ctx->run(d,ctx,0));
        ArgumentBuilder<CommandSourceStack,?> child=null;
        for(int i=d.args.size()-1;i>=0;i--){
            var param=d.args.get(i);
            var node=argument(param);
            int count=i+1;
            if(count>=d.required)node.executes(ctx->run(d,ctx,count));
            if(child!=null)node.then(child);
            child=node;
        }
        if(child!=null)literal.then(child);
        bound.getDispatcher().register(literal);
    }
    private static net.minecraft.core.Registry<?> registry(Kind kind){
        return switch(kind){
            case BlockType->BuiltInRegistries.BLOCK;
            case EntityType->BuiltInRegistries.ENTITY_TYPE;
            case ItemType->BuiltInRegistries.ITEM;
            default->throw new IllegalArgumentException();
        };
    }
    private static ArgumentBuilder<CommandSourceStack,?> argument(Param p){
        return switch(p.kind){
            case Boolean->Commands.argument(p.name,BoolArgumentType.bool());
            case Integer->Commands.argument(p.name,IntegerArgumentType.integer());
            case Float->Commands.argument(p.name,FloatArgumentType.floatArg());
            case String->Commands.argument(p.name,StringArgumentType.string());
            case Enum->Commands.argument(p.name,StringArgumentType.word())
                .suggests((ctx,b)->SharedSuggestionProvider.suggest(p.choices,b));
            case Location->Commands.argument(p.name,Vec3Argument.vec3(false));
            case PlayerSelector->Commands.argument(p.name,EntityArgument.players());
            case EntitySelector->Commands.argument(p.name,EntityArgument.entities());
            default->Commands.argument(p.name,ResourceLocationArgument.id())
                .suggests((ctx,b)->SharedSuggestionProvider.suggestResource(registry(p.kind).keySet(),b));
        };
    }
    private static CommandSyntaxException invalid(String message){
        return new SimpleCommandExceptionType(Component.literal(message)).create();
    }
    private Object read(Scripts m,Param p,CommandContext<CommandSourceStack> ctx) throws CommandSyntaxException {
        return switch(p.kind){
            case Boolean->BoolArgumentType.getBool(ctx,p.name);
            case Integer->(double)IntegerArgumentType.getInteger(ctx,p.name);
            case Float->(double)FloatArgumentType.getFloat(ctx,p.name);
            case String->StringArgumentType.getString(ctx,p.name);
            case Enum->{
                var word=StringArgumentType.getString(ctx,p.name);
                if(!p.choices.contains(word))throw invalid("Expected one of "+p.choices);
                yield word;
            }
            case Location->point(Vec3Argument.getVec3(ctx,p.name));
            case PlayerSelector,EntitySelector->{
                var targets=p.kind==Kind.PlayerSelector?EntityArgument.getPlayers(ctx,p.name):EntityArgument.getEntities(ctx,p.name);
                if(targets.size()>256)throw invalid("Too many command targets (limit 256)");
                yield new ArrayList<>(targets.stream().map(m::entity).toList());
            }
            default->{
                var id=ResourceLocationArgument.getId(ctx,p.name);
                if(!registry(p.kind).containsKey(id))throw invalid("Unknown "+p.kind+" "+id);
                yield new Host().field("id",id.toString());
            }
        };
    }
    private Obj origin(Scripts module,CommandSourceStack source){
        var actor=source.getEntity();
        var level=source.getLevel();
        var pos=BlockPos.containing(source.getPosition());
        boolean block=actor==null&&valid(level,pos)&&level.getBlockEntity(pos) instanceof CommandBlockEntity b
            &&source.withSource(b.getCommandBlock())==source;
        return new Host().field("sourceType",actor!=null?"Entity":block?"Block":"Server")
            .field("sourceEntity",module.entity(actor)).field("sourceBlock",block?module.block(level,pos):null).field("initiator",null);
    }
    private int run(Definition d,CommandContext<CommandSourceStack> ctx,int count) throws CommandSyntaxException {
        var s=ctx.getSource();
        if(!server.isSameThread()||bound!=server.getCommands()||!permitted(d,s))throw invalid("Command unavailable");
        Object[] args=new Object[1+d.args.size()];
        args[0]=origin(d.module,s);
        for(int i=0;i<count;i++)args[i+1]=read(d.module,d.args.get(i),ctx);
        try{
            Object response;
            restricted++;
            try{response=d.module.call(d.callback,args);}finally{restricted--;}
            if(response==null)return 1;
            require(response instanceof Obj o&&o.get("status") instanceof Number,"Expected a synchronous CustomCommandResult");
            var result=(Obj)response;
            boolean ok=integer(result.get("status"),0,1)==0;
            if(result.get("message")!=null){
                var message=text(result.get("message"));
                if(ok)s.sendSuccess(()->message,false);
                else s.sendFailure(message);
            }
            return ok?1:0;
        }catch(RuntimeException e){
            d.module.error(e);
            throw invalid("Script command failed: "+d.name);
        }
    }
}
