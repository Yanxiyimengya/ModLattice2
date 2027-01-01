// Reuse the same pre-data-pack dimension factories and immutable terrain algorithm.
const fs=require('node:fs')
const {select}=require('../portable/build.cjs')
module.exports=function world15(src,fabric){
 const base=fabric?select(fs.readFileSync(__dirname+'/../portable/LegacyWorld.java','utf8'),15):require('./content.cjs')(15)
 const names={
   'net.minecraft.block.pattern.BlockPattern':'net.minecraft.world.level.block.state.pattern.BlockPattern',
   'net.minecraft.util.Identifier':'net.minecraft.resources.ResourceLocation',
   'net.minecraft.util.math.Vec3d':'net.minecraft.world.phys.Vec3',
   'net.minecraft.util.registry.Registry':'net.minecraft.core.Registry',
   'net.minecraft.world.biome.Biome':'net.minecraft.world.level.biome.Biome',
   'net.minecraft.world.biome.source.*':'net.minecraft.world.level.biome.*',
   'net.minecraft.world.dimension.*':'net.minecraft.world.level.dimension.*',
   'net.minecraft.world.gen.chunk.*':'net.minecraft.world.level.chunk.*;\nimport net.minecraft.world.level.levelgen.*;\nimport net.minecraft.world.level.levelgen.flat.*',
   'net.minecraft.world.gen.surfacebuilder.SurfaceBuilder':'net.minecraft.world.level.levelgen.surfacebuilders.SurfaceBuilder',
   'org.modlattice.portable':'org.modlattice.items','Content.each':'Items.each',
   'Identifier':'ResourceLocation','Vec3d':'Vec3','Biome.Settings':'Biome.BiomeBuilder',
   'configureSurfaceBuilder':'surfaceBuilder','GRASS_CONFIG':'CONFIG_GRASS',
   'category(Biome.Category':'biomeCategory(Biome.BiomeCategory','DimensionType.byId':'DimensionType.getByName',
   'BlockPattern.TeleportTarget':'BlockPattern.PortalInfo','entity.getPos()':'entity.position()',
   'OverworldDimension':'NormalDimension','createChunkGenerator':'createRandomLevelGenerator',
   'FlatChunkGeneratorConfig config':'FlatLevelGeneratorSettings config',
   'new FlatChunkGeneratorConfig()':'new FlatLevelGeneratorSettings()',
   'config.getLayers()':'config.getLayersInfo()','FlatChunkGeneratorLayer':'FlatLayerInfo',
   'updateLayerBlocks':'updateLayers','FixedBiomeSourceConfig':'FixedBiomeSourceSettings',
   'getLevelProperties()':'getLevelData()','FlatChunkGenerator':'FlatLevelSource'
 }
 let body=base
 for(const [old,name] of Object.entries(names))body=body.replaceAll(old,name)
 src['LegacyWorld.java']=body.replace('Biome biome=Registry.BIOME',[
   'if(s.has("terrain"))return new Terrain(w,Terrain.source(w,s),0,256,s.getAsJsonObject("terrain"),s.get("decoration").getAsBoolean(),s.get("structures").getAsBoolean());',
   '                    Biome biome=Registry.BIOME'
 ].join('\n'))
 src['Terrain.java']=src['Terrain.java']
   .replace(/^import com.mojang.serialization.*\n/gm,'')
   .replace('extends ChunkGenerator {','extends ChunkGenerator<net.minecraft.world.level.levelgen.ChunkGeneratorSettings> {')
   .replace(/    static final ResourceLocation ID=[^]*?    private record Ore/,[
     '    static BiomeSource source(Level w,JsonObject spec){',
     '        var src=spec.getAsJsonObject("biome_source");',
     '        if(!src.has("biomes"))return new FixedBiomeSource(new FixedBiomeSourceSettings(w.getLevelData())',
     '            .setBiome(Registry.BIOME.get(new ResourceLocation(src.get("biome").getAsString()))));',
     '        List<Biome> choices=new ArrayList<>();',
     '        for(var id:src.getAsJsonArray("biomes"))choices.add(Registry.BIOME.get(new ResourceLocation(id.getAsString())));',
     '        return new BiomeSource(new LinkedHashSet<>(choices)){',
     '            public Biome getNoiseBiome(int x,int y,int z){',
     '                double n=plane(x*4.0/num(src,"scale"),z*4.0/num(src,"scale"),0,num(src,"seed")+7201);',
     '                int i=0;var edges=src.getAsJsonArray("thresholds");',
     '                while(i<edges.size()&&edges.get(i).getAsDouble()<=n)i++;',
     '                return choices.get(i);',
     '            }',
     '        };',
     '    }',
     '    private record Ore'
   ].join('\n'))
   .replace('private Terrain(BiomeSource','Terrain(Level w,BiomeSource')
   .replace(/super\(biomes,new net\.minecraft.*;/,'super(w,biomes,new net.minecraft.world.level.levelgen.ChunkGeneratorSettings());')
   .replace('fillFromNoise(LevelAccessor region,StructureFeatureManager manager,','fillFromNoise(LevelAccessor region,')
   .replace(/    @Override public NoiseColumn getBaseColumn[^]*?    @Override public void buildSurfaceAndBedrock/,'    @Override public int getSpawnHeight(){return base+1;}\n    @Override public void buildSurfaceAndBedrock')
   .replace(/    @Override public void spawnOriginalMobs.*\n/,'')
}
