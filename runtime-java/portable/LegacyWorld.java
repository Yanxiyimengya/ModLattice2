package org.modlattice.portable;

import com.google.gson.*;
import net.fabricmc.fabric.api.dimension.v1.FabricDimensionType;
import net.minecraft.block.pattern.BlockPattern;
import net.minecraft.util.Identifier;
import net.minecraft.util.math.Vec3d;
import net.minecraft.util.registry.Registry;
import net.minecraft.world.biome.Biome;
import net.minecraft.world.biome.source.*;
import net.minecraft.world.dimension.*;
import net.minecraft.world.gen.chunk.*;
import net.minecraft.world.gen.surfacebuilder.SurfaceBuilder;

/** Before the data pack registries, a dimension is a type with a generator factory. */
final class LegacyWorld {
    static void register(){
        Content.each("biomes",(id,s)->{
            float rain=s.get("downfall").getAsFloat(),temp=s.get("temperature").getAsFloat();
            Biome.Settings settings=new Biome.Settings().configureSurfaceBuilder(SurfaceBuilder.DEFAULT,SurfaceBuilder.GRASS_CONFIG)
                .precipitation(rain==0?Biome.Precipitation.NONE:temp<.15f?Biome.Precipitation.SNOW:Biome.Precipitation.RAIN)
                .category(Biome.Category.PLAINS).depth(.125f).scale(.05f).temperature(temp).downfall(rain)
                .waterColor(4159204).waterFogColor(329011).parent(null);
            Registry.register(Registry.BIOME,id,new Biome(settings){});
        });
        Content.each("dimensions",(id,s)->FabricDimensionType.builder()
            .defaultPlacer((entity,dest,dir,x,y)->new BlockPattern.TeleportTarget(entity.getPos(),new Vec3d(0,0,0),0))
            .skyLight(true)
            .factory((w,key)->new OverworldDimension(w,key){
                @Override public DimensionType getType(){return key;}
                @Override public ChunkGenerator<?> createChunkGenerator(){
                    Biome biome=Registry.BIOME.get(new Identifier(s.get("biome").getAsString()));
                    FlatChunkGeneratorConfig config=new FlatChunkGeneratorConfig();
                    config.setBiome(biome);
                    for(JsonElement e:s.getAsJsonArray("layers")){
                        JsonObject layer=e.getAsJsonObject();
                        Identifier block=new Identifier(layer.get("block").getAsString());
                        config.getLayers().add(new FlatChunkGeneratorLayer(layer.get("height").getAsInt(),Registry.BLOCK.get(block)));
                    }
                    config.updateLayerBlocks();
                    FixedBiomeSourceConfig fixed=new FixedBiomeSourceConfig(); // @..14
                    FixedBiomeSourceConfig fixed=new FixedBiomeSourceConfig(w.getLevelProperties()); // @15..
                    return new FlatChunkGenerator(w,new FixedBiomeSource(fixed.setBiome(biome)),config);
                }
            }).buildAndRegister(id));
    }
}
