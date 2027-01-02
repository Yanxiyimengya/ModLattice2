package org.modlattice.portable;

import java.util.*;
import java.util.function.Function;
import net.minecraft.entity.player.EntityPlayerMP;
import net.minecraft.server.MinecraftServer;
import net.minecraft.util.ResourceLocation;
import net.minecraft.util.math.BlockPos;
import net.minecraft.block.state.IBlockState;
import net.minecraft.world.*;
import net.minecraft.world.dimension.DimensionType; // @13..
import net.minecraftforge.common.DimensionManager;
import net.minecraftforge.fml.common.registry.ForgeRegistries; // @..12
import net.minecraftforge.registries.ForgeRegistries; // @13..
import static org.modlattice.portable.ScriptVM.*;

// Dimension handles are logical IDs. Never retain an unloaded WorldServer or force
// a chunk to load in response to a query, even for a saved Block reference.
final class ClassicWorld {
    private final MinecraftServer server;
    private final Map<String,Dim> dimensions=new LinkedHashMap<>();
    private final Function<EntityPlayerMP,Obj> wrap;
    private final Map<String,IBlockState> states=new HashMap<>(); // @..12
    private final Map<IBlockState,String> aliases=new HashMap<>(); // @..12
    ClassicWorld(MinecraftServer server,Function<EntityPlayerMP,Obj> wrap){
        this.server=server;this.wrap=wrap;
        for(int index:DimensionManager.getStaticDimensionIDs()){ // @..12
            String id=index==0?"minecraft:overworld":index==-1?"minecraft:nether":index==1?"minecraft:the_end":DimensionManager.getProviderType(index).getName(); // @..12
            if(id.contains(":"))dimensions.put(id,new Dim(id,index)); // @..12
        } // @..12
        if(ForgeContent.root.has("blockAliases"))ForgeContent.root.getAsJsonObject("blockAliases").entrySet().forEach(e->{ // @..12
            com.google.gson.JsonArray pair=e.getValue().getAsJsonArray(); // @..12
            ResourceLocation key=new ResourceLocation(pair.get(0).getAsString()); // @..12
            if(!ForgeRegistries.BLOCKS.containsKey(key))return; // @..12
            IBlockState state=ForgeRegistries.BLOCKS.getValue(key).getStateFromMeta(pair.get(1).getAsInt()); // @..12
            states.put("minecraft:"+e.getKey(),state);aliases.put(state,"minecraft:"+e.getKey()); // @..12
        }); // @..12
        for(Object entry:DimensionManager.getRegistry()){ // @13..
            if(!(entry instanceof DimensionType type))continue; // @13..
            String id=canonical(DimensionType.getKey(type).toString()); // @13..
            dimensions.put(id,new Dim(id,type)); // @13..
        } // @13..
    }
    private static String canonical(String id){return id.equals("minecraft:the_nether")?"minecraft:nether":id;}
    private static String key(Object v){return new ResourceLocation(str(v instanceof Obj o?o.read("id"):v)).toString();}
    private static int integer(Object value,int lo,int hi){
        double n=num(value);
        if(n!=(int)n||n<lo||n>hi)throw new IllegalArgumentException("Invalid integer");
        return (int)n;
    }
    private static int coordinate(Object n){
        double v=num(n);
        if(!(v>=-30000000&&v<30000000))throw new IllegalArgumentException("Invalid location");
        return (int)Math.floor(v);
    }
    private static BlockPos pos(Object value){
        Obj p=(Obj)value;return new BlockPos(coordinate(p.get("x")),coordinate(p.get("y")),coordinate(p.get("z")));
    }
    private static Obj point(BlockPos p,double xz,double y){
        return new Obj().field("x",p.getX()+xz).field("y",p.getY()+y).field("z",p.getZ()+xz);
    }
    private static boolean height(BlockPos p){return p.getY()>=0&&p.getY()<256;}
    private static boolean loaded(WorldServer w,BlockPos p){
        return w!=null&&height(p)&&w.isBlockLoaded(p,false);
    }
    private static void require(WorldServer w,BlockPos p){
        if(!loaded(w,p))throw new IllegalArgumentException("Unloaded block");
    }
    private static double sky(WorldServer w,BlockPos p){
        require(w,p);
        return w.getLightFor(EnumSkyBlock.SKY,p); // @..12
        return w.getLightFor(EnumLightType.SKY,p); // @13..
    }
    private static double light(WorldServer w,BlockPos p){
        require(w,p);return w.getLight(p);
    }
    private String type(IBlockState s){
        if(aliases.containsKey(s))return aliases.get(s); // @..12
        return s.getBlock().getRegistryName().toString();
    }
    private Object set(WorldServer w,BlockPos p,Object id){
        require(w,p);
        String name=key(id);
        ResourceLocation key=new ResourceLocation(name);
        IBlockState s=null;
        s=states.get(name); // @..12
        if(s==null){
            if(!ForgeRegistries.BLOCKS.containsKey(key))throw new IllegalArgumentException("Unknown block "+key);
            s=ForgeRegistries.BLOCKS.getValue(key).getDefaultState();
        }
        if(!w.setBlockState(p,s,3)&&!w.getBlockState(p).equals(s))throw new IllegalArgumentException("Cannot change block");
        return null;
    }
    Dim at(WorldServer w){
        for(Dim d:dimensions.values())if(d.identifies(w))return d;
        throw new IllegalArgumentException("Unknown dimension");
    }
    void bind(Obj world,Obj javaApi){
        WorldServer base=server.getWorld(0); // @..12
        WorldServer base=server.getWorld(DimensionType.OVERWORLD); // @13..
        world.field("seed",(double)base.getSeed())
            .fn("getDimension",a->Objects.requireNonNull(dimensions.get(canonical(key(a[0]))),"Unknown dimension"))
            .fn("getDay",a->(double)Math.floorDiv(base.getDayTime(),24000L))
            .fn("getMoonPhase",a->(double)Math.floorMod(Math.floorDiv(base.getDayTime(),24000L),8L))
            .fn("getAbsoluteTime",a->(double)base.getDayTime())
            .fn("getTimeOfDay",a->(double)Math.floorMod(base.getDayTime(),24000L))
            .fn("setTimeOfDay",a->{base.setDayTime(Math.floorDiv(base.getDayTime(),24000L)*24000+integer(a[0],0,23999));return null;})
            .fn("setAbsoluteTime",a->{
                double t=num(a[0]);if(t<0||t>9007199254740991d||t!=(long)t)throw new IllegalArgumentException("Invalid time");
                base.setDayTime((long)t);return null;
            })
            .fn("getDefaultSpawnLocation",a->point(base.getSpawnPoint(),0,0))
            .fn("setDefaultSpawnLocation",a->{
                BlockPos p=pos(a[0]);if(!height(p))throw new IllegalArgumentException("Invalid spawn");
                base.setSpawnPoint(p);return null;
            })
            .fn("getDifficulty",a->{String n=server.getDifficulty().name();return n.substring(0,1)+n.substring(1).toLowerCase(Locale.ROOT);})
            .fn("setDifficulty",a->{server.setDifficultyForAllWorlds(EnumDifficulty.valueOf(str(a[0]).toUpperCase(Locale.ROOT)));return null;});
        javaApi.fn("getDimensions",a->new ArrayList<>(dimensions.values()));
    }
    final class Dim extends Host {
        final int index; // @..12
        final DimensionType type; // @13..
        boolean identifies(WorldServer w){
            return w.provider.getDimension()==index; // @..12
            return w.getDimension().getType()==type; // @13..
        }
        WorldServer level(){
            return DimensionManager.getWorld(index); // @..12
            for(WorldServer w:server.getWorlds())if(identifies(w))return w; // @13..
            return null; // @13..
        }
        Dim(String id,int index){this.index=index; // @..12
        Dim(String id,DimensionType type){this.type=type; // @13..
            field("id",id).field("heightRange",new Obj().field("min",0d).field("max",256d))
                .fn("getPlayers",a->{
                    if(a.length!=0)throw new IllegalArgumentException("Unsupported player filter");
                    List<Obj> players=new ArrayList<>();
                    for(EntityPlayerMP p:server.getPlayerList().getPlayers())if(identifies(p.getServerWorld()))players.add(wrap.apply(p));
                    return players;
                })
                .fn("isChunkLoaded",a->{WorldServer w=level();return w!=null&&w.isBlockLoaded(pos(a[0]),false);})
                .fn("getBlock",a->block(pos(a[0])))
                .fn("getTopmostBlock",a->{
                    Obj coords=(Obj)a[0];
                    int x=coordinate(coords.get("x")),z=coordinate(coords.get("z"));
                    int y=a.length>1?integer(a[1],0,255):255;
                    WorldServer w=level();
                    if(!loaded(w,new BlockPos(x,y,z)))return null;
                    for(;y>=0;y--){
                        charge(5);
                        BlockPos p=new BlockPos(x,y,z);
                        if(!w.isAirBlock(p))return block(p);
                    }
                    return null;
                })
                .fn("getSkyLightLevel",a->sky(level(),pos(a[0])))
                .fn("getLightLevel",a->light(level(),pos(a[0])))
                .fn("getBiome",a->{
                    WorldServer w=level();BlockPos p=pos(a[0]);require(w,p);
                    return new Host().field("id",w.getBiome(p).getRegistryName().toString());
                })
                .fn("setBlockType",a->set(level(),pos(a[0]),a[1]));
        }
        Host block(BlockPos p){
            if(!loaded(level(),p))return null;
            Host b=new Host(){
                @Override boolean isInstance(String type){return type.equals("Block");}
                @Override Object read(String k){
                    if(containsKey(k))return super.read(k);
                    WorldServer w=level();
                    if(k.equals("isValid"))return loaded(w,p);
                    require(w,p);
                    IBlockState s=w.getBlockState(p);
                    switch(k){
                        case "#storage":return w.getTileEntity(p) instanceof ClassicBox?((ClassicBox)w.getTileEntity(p)).view(w,p):null;
                        case "location":return point(p,0,0);
                        case "typeId":return type(s);
                        case "type":return new Host().field("id",type(s));
                        case "isAir":return w.isAirBlock(p);
                        case "isLiquid":return s.getMaterial().isLiquid();
                        default:return super.read(k);
                    }
                }
            };
            b.field("dimension",this).field("x",(double)p.getX()).field("y",(double)p.getY()).field("z",(double)p.getZ())
                .fn("above",a->block(p.up(distance(a)))).fn("below",a->block(p.down(distance(a))))
                .fn("north",a->block(p.north(distance(a)))).fn("south",a->block(p.south(distance(a))))
                .fn("east",a->block(p.east(distance(a)))).fn("west",a->block(p.west(distance(a))))
                .fn("offset",a->block(p.add(pos(a[0]))))
                .fn("center",a->point(p,.5,.5)).fn("bottomCenter",a->point(p,.5,0))
                .fn("getSkyLightLevel",a->sky(level(),p)).fn("getLightLevel",a->light(level(),p))
                .fn("getRedstonePower",a->{WorldServer w=level();require(w,p);return (double)w.getRedstonePowerFromNeighbors(p);})
                .fn("setType",a->set(level(),p,a[0]));
            return b;
        }
        int distance(Object[] a){return a.length==0?1:integer(a[0],0,512);}
    }
}
