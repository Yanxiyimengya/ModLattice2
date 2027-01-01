package org.modlattice.items;

import com.google.gson.*;
import com.mojang.serialization.*;
import com.mojang.serialization.codecs.RecordCodecBuilder;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import java.util.stream.Stream;
import net.minecraft.core.*;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.resources.*;
import net.minecraft.server.level.WorldGenRegion;
import net.minecraft.world.level.*;
import net.minecraft.world.level.biome.*;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.chunk.*;
import net.minecraft.world.level.levelgen.*;
import net.minecraft.world.level.levelgen.blending.Blender;
import net.minecraft.world.level.levelgen.structure.templatesystem.StructureTemplateManager;

// Immutable after decoding. No server ticks or shared mutable generator state.
public final class Terrain extends ChunkGenerator {
    static final ResourceLocation ID=ResourceLocation.parse("modlattice_items:terrain");
    private static final Codec<JsonObject> PLAN=Codec.PASSTHROUGH.xmap(
        d->d.convert(JsonOps.INSTANCE).getValue().getAsJsonObject(),o->new Dynamic<>(JsonOps.INSTANCE,o));
    static final MapCodec<Terrain> CODEC=RecordCodecBuilder.mapCodec(b->b.group(
        BiomeSource.CODEC.fieldOf("biome_source").forGetter(Terrain::getBiomeSource),
        Codec.INT.fieldOf("min_y").forGetter(t->t.min),
        Codec.INT.fieldOf("height").forGetter(t->t.depth),
        PLAN.fieldOf("terrain").forGetter(t->t.plan),
        Codec.BOOL.fieldOf("decoration").forGetter(t->t.decorate),
        Codec.BOOL.fieldOf("structures").forGetter(t->t.structures)
    ).apply(b,Terrain::new));

    static final class ClimateBands extends BiomeSource {
        static final MapCodec<ClimateBands> CODEC=RecordCodecBuilder.mapCodec(b->b.group(
            Biome.CODEC.listOf().fieldOf("biomes").forGetter(t->t.biomes),
            Codec.DOUBLE.listOf().fieldOf("thresholds").forGetter(t->t.thresholds),
            Codec.INT.fieldOf("scale").forGetter(t->t.scale),
            Codec.INT.fieldOf("seed").forGetter(t->t.seed)
        ).apply(b,ClimateBands::new));
        final List<Holder<Biome>> biomes;
        final List<Double> thresholds;
        final int scale,seed;
        ClimateBands(List<Holder<Biome>> biomes,List<Double> thresholds,int scale,int seed){
            this.biomes=biomes;this.thresholds=thresholds;this.scale=scale;this.seed=seed;
        }
        @Override protected MapCodec<ClimateBands> codec(){return CODEC;}
        @Override protected Stream<Holder<Biome>> collectPossibleBiomes(){return biomes.stream();}
        @Override public Holder<Biome> getNoiseBiome(int x,int y,int z,Climate.Sampler sampler){
            double n=plane(x*4.0/scale,z*4.0/scale,0,seed+7201);
            int i=0;
            while(i<thresholds.size()&&thresholds.get(i)<=n)i++;
            return biomes.get(i);
        }
    }

    private record Ore(BlockState block,BlockState host,int low,int high,int scale,double threshold){}
    private record Part(BlockState block,int x,int y,int z,int width,int height,int length){}
    private record Feature(int spacing,double chance,Part[] parts){}
    private final JsonObject plan;
    private final int min,depth,base,sea,seed,amplitude,octaves,scale,radius,blend,biomeScale,caveScale;
    private final boolean flat,islands,decorate,structures;
    private final double cutoff,caveThreshold;
    private final BlockState fluid;
    private final BlockState[] layers,surfaces;
    private final double[] thresholds;
    private final Ore[] ores;
    private final Feature[] features;
    private static int num(JsonObject obj,String key){return obj.get(key).getAsInt();}
    private static BlockState block(JsonObject obj,String key){
        ResourceLocation id=ResourceLocation.parse(obj.get(key).getAsString());
        return BuiltInRegistries.BLOCK.getOptional(id).orElseThrow(()->new IllegalArgumentException("Unknown terrain block "+id)).defaultBlockState();
    }
    private Terrain(BiomeSource biomes,int min,int depth,JsonObject p,boolean decorate,boolean structures){
        super(biomes,b->decorate?b.value().getGenerationSettings():BiomeGenerationSettings.EMPTY);
        this.min=min;this.depth=depth;this.plan=p;this.decorate=decorate;this.structures=structures;
        flat=p.get("mode").getAsString().equals("flat");islands=p.get("mode").getAsString().equals("islands");
        base=num(p,"base");seed=num(p,"seed");scale=num(p,"scale");amplitude=num(p,"amplitude");octaves=num(p,"octaves");
        cutoff=p.get("cutoff").getAsDouble();radius=num(p,"spawnRadius");blend=num(p,"blend");
        sea=p.has("seaLevel")?num(p,"seaLevel"):min-1;fluid=block(p,"fluid");biomeScale=num(p,"biomeScale");
        var cave=p.getAsJsonObject("caves");
        caveScale=cave==null?0:num(cave,"scale");caveThreshold=cave==null?0:cave.get("threshold").getAsDouble();
        var blocks=new ArrayList<BlockState>();
        for(var e:p.getAsJsonArray("layers")){
            var row=e.getAsJsonObject();
            blocks.addAll(Collections.nCopies(num(row,"depth"),block(row,"block")));
        }
        layers=blocks.toArray(BlockState[]::new);
        var bands=p.getAsJsonArray("regions");
        thresholds=new double[bands.size()];surfaces=new BlockState[bands.size()];
        for(int i=0;i<bands.size();i++){
            var band=bands.get(i).getAsJsonObject();
            thresholds[i]=band.get("threshold").getAsDouble();surfaces[i]=block(band,"surface");
        }
        ores=p.getAsJsonArray("ores").asList().stream().map(JsonElement::getAsJsonObject)
            .map(o->new Ore(block(o,"block"),block(o,"replace"),num(o,"minY"),num(o,"maxY"),num(o,"scale"),o.get("threshold").getAsDouble())).toArray(Ore[]::new);
        features=p.getAsJsonArray("features").asList().stream().map(JsonElement::getAsJsonObject)
            .map(f->new Feature(num(f,"spacing"),f.get("chance").getAsDouble(),
                f.getAsJsonArray("parts").asList().stream().map(JsonElement::getAsJsonObject)
                    .map(o->new Part(block(o,"block"),num(o,"x"),num(o,"y"),num(o,"z"),num(o,"width"),num(o,"height"),num(o,"length")))
                    .toArray(Part[]::new))).toArray(Feature[]::new);
    }
    private static double hash(int x,int y,int z,int seed){
        int v=x*374761393^y*1274126177^z*668265263^seed;
        v=(v^(v>>>13))*1274126177;
        return Integer.toUnsignedLong(v^(v>>>16))/4294967296.0;
    }
    private static double smooth(double t){return t*t*(3-2*t);}
    private static double mix(double a,double b,double t){return a+(b-a)*t;}
    private static double plane(double x,double z,int y,int seed){
        int a=(int)Math.floor(x),b=(int)Math.floor(z);
        double u=smooth(x-a),v=smooth(z-b);
        return mix(mix(hash(a,y,b,seed),hash(a+1,y,b,seed),u),mix(hash(a,y,b+1,seed),hash(a+1,y,b+1,seed),u),v);
    }
    private double volume(int x,int y,int z,double scale,int salt){
        int a=(int)Math.floor(y/scale),s=seed+salt;
        return mix(plane(x/scale,z/scale,a,s),plane(x/scale,z/scale,a+1,s),smooth(y/scale-a));
    }
    private int height(int x,int z){
        if(flat)return base;
        double r=Math.sqrt((double)x*x+(double)z*z);
        if(radius>0&&r<=radius)return base;
        double n=0,weight=1,total=0,size=scale;
        for(int k=0;k<octaves;k++,weight*=.5,size*=.5){
            n+=weight*plane(x/size,z/size,0,seed+k*31);
            total+=weight;
        }
        n/=total;
        boolean transition=radius>0&&r<radius+blend;
        if(islands&&n<cutoff&&!transition)return min-1;
        double t=transition?smooth((r-radius)/blend):1;
        return base+(int)Math.floor((2*n-1)*amplitude*t+.5);
    }
    private BlockState surface(int x,int z){
        if(thresholds.length!=0){
            double noise=plane((x&~3)/(double)biomeScale,(z&~3)/(double)biomeScale,0,seed+7201);
            for(int i=thresholds.length-1;i>=0;i--)if(thresholds[i]<=noise)return surfaces[i];
        }
        return layers[0];
    }
    private int column(int x,int z,BlockState[] column){
        int h=height(x,z),bottom=Math.max(min,h-layers.length+1);
        for(int y=h;y>=bottom;y--){
            int d=h-y;
            BlockState state=d==0?surface(x,z):layers[d];
            if(d>1&&caveScale>0&&volume(x,y,z,caveScale,901)>caveThreshold)continue;
            for(int i=0;i<ores.length;i++){
                Ore o=ores[i];
                if(y>=o.low&&y<=o.high&&state==o.host&&volume(x,y,z,o.scale,301+i)>o.threshold){state=o.block;break;}
            }
            column[y-min]=state;
        }
        if(sea>h)Arrays.fill(column,h+1-min,sea+1-min,fluid);
        int top=Math.max(h,sea);
        for(int i=0;i<features.length;i++){
            Feature f=features[i];
            int s=f.spacing,a=Math.floorDiv(x,s),b=Math.floorDiv(z,s);
            if(hash(a,0,b,seed+5001+i)>=f.chance)continue;
            int cx=a*s+s/2,cz=b*s+s/2,origin=height(cx,cz);
            if(origin<min||origin<sea)continue;
            for(Part part:f.parts){
                int dx=x-cx-part.x,dz=z-cz-part.z;
                if(dx<0||dx>=part.width||dz<0||dz>=part.length)continue;
                int start=Math.max(origin+part.y,top+1),end=origin+part.y+part.height-1;
                if(start<=end){Arrays.fill(column,start-min,end+1-min,part.block);top=end;}
            }
        }
        return top;
    }
    @Override public CompletableFuture<ChunkAccess> fillFromNoise(Blender blender,RandomState random,StructureManager manager,ChunkAccess chunk){
        var column=new BlockState[depth];
        var cursor=new BlockPos.MutableBlockPos();
        var ocean=chunk.getOrCreateHeightmapUnprimed(Heightmap.Types.OCEAN_FLOOR_WG);
        var surface=chunk.getOrCreateHeightmapUnprimed(Heightmap.Types.WORLD_SURFACE_WG);
        for(int dx=0;dx<16;dx++)for(int dz=0;dz<16;dz++){
            int x=chunk.getPos().getMinBlockX()+dx,z=chunk.getPos().getMinBlockZ()+dz;
            int top=column(x,z,column);
            for(int y=top;y>=min;y--){
                BlockState block=column[y-min];
                if(block==null)continue;
                column[y-min]=null;
                chunk.setBlockState(cursor.set(x,y,z),block,false);
                ocean.update(dx,y,dz,block);surface.update(dx,y,dz,block);
            }
        }
        return CompletableFuture.completedFuture(chunk);
    }
    @Override public int getBaseHeight(int x,int z,Heightmap.Types type,LevelHeightAccessor level,RandomState state){
        var blocks=new BlockState[depth];
        for(int y=column(x,z,blocks);y>=min;y--)if(blocks[y-min]!=null&&type.isOpaque().test(blocks[y-min]))return y+1;
        return min;
    }
    @Override public NoiseColumn getBaseColumn(int x,int z,LevelHeightAccessor level,RandomState state){
        var blocks=new BlockState[depth];
        Arrays.fill(blocks,Blocks.AIR.defaultBlockState());column(x,z,blocks);
        return new NoiseColumn(min,blocks);
    }
    @Override public void applyBiomeDecoration(WorldGenLevel level,ChunkAccess chunk,StructureManager manager){
        if(decorate||structures)super.applyBiomeDecoration(level,chunk,manager);
    }
    @Override public void createStructures(RegistryAccess registry,ChunkGeneratorStructureState state,StructureManager manager,ChunkAccess chunk,StructureTemplateManager templates,ResourceKey<Level> dimension){
        if(structures)super.createStructures(registry,state,manager,chunk,templates,dimension);
    }
    @Override protected MapCodec<Terrain> codec(){return CODEC;}
    @Override public int getGenDepth(){return depth;}
    @Override public int getMinY(){return min;}
    @Override public int getSeaLevel(){return Math.max(min,sea);}
    @Override public void applyCarvers(WorldGenRegion region,long seed,RandomState state,BiomeManager biomes,StructureManager structures,ChunkAccess chunk){}
    @Override public void buildSurface(WorldGenRegion region,StructureManager structures,RandomState state,ChunkAccess chunk){}
    @Override public void spawnOriginalMobs(WorldGenRegion region){}
    @Override public void addDebugScreenInfo(List<String> info,RandomState state,BlockPos pos){info.add("ModLattice Y "+height(pos.getX(),pos.getZ()));}
}
