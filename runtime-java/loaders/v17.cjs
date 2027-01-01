// Pre-Holder registry access, worldgen and Gson 2.8.0. Run after v18.
module.exports=function adapt(src,loader){
 for(const f in src)src[f]=src[f]
   .replaceAll('JsonParser.parseString(','new JsonParser().parse(')
   .replaceAll('JsonParser.parseReader(','new JsonParser().parse(')
   .replace(/(\w+)\.deepCopy\(\)/g,'new JsonParser().parse($1.toString()).getAsJsonObject()')
   .replace('group(key).keySet()','group(key).entrySet().stream().map(Map.Entry::getKey).toList()')
   .replace('w.isHoveredOrFocused()','w.isHovered()||w.isFocused()')
   .replace('MaterialColor.byId(i)','MaterialColor.MATERIAL_COLORS[i]')
 for(const f of ['ScriptInventory.java','ScriptObjects.java'])src[f]=src[f]
   .replaceAll('item.getTags().','net.minecraft.tags.ItemTags.getAllTags().getMatchingTags(item.getItem()).stream().')
   .replace(/(l\.getBlockState\(p\)|\bs)\.getTags\(\)\./g,'net.minecraft.tags.BlockTags.getAllTags().getMatchingTags($1.getBlock()).stream().')
   .replaceAll('t->t.location().','t->t.')
   .replace('level.getBiome(new BlockPos(vector(a[0]))).unwrapKey().orElseThrow().location()',
     'level.registryAccess().registryOrThrow(Registry.BIOME_REGISTRY).getKey(level.getBiome(new BlockPos(vector(a[0]))))')
 src['Terrain.java']=src['Terrain.java']
   .replace(/^.*(?:import .*\.Blender;|climateSampler\(|addDebugScreenInfo\().*\n/gm,'')
   .replace('commonCodec(b).and(b.group(','b.group(').replace(')).apply(b,Terrain::new)',').apply(b,Terrain::new)')
   .replaceAll('List<Holder<Biome>>','List<java.util.function.Supplier<Biome>>')
   .replace('super(biomes);','super(biomes.stream());')
   .replace('Holder<Biome> getNoiseBiome','Biome getNoiseBiome').replace(',Climate.Sampler sampler','')
   .replace('return biomes.get(i);','return biomes.get(i).get();')
   .replace('Registry<net.minecraft.world.level.levelgen.structure.StructureSet> sets,','')
   .replace('super(sets,Optional.empty(),biomes);','super(biomes,new net.minecraft.world.level.levelgen.StructureSettings(structures));')
   .replace('Blender blender,','')
   .replace('WorldGenLevel level,ChunkAccess chunk,StructureFeatureManager manager','WorldGenRegion level,StructureFeatureManager manager')
   .replace('applyBiomeDecoration(level,chunk,manager)','applyBiomeDecoration(level,manager)')
   .replace('WorldGenRegion region,long seed,BiomeManager biomes,StructureFeatureManager structures,','long seed,BiomeManager biomes,')
   .replace('buildSurface(WorldGenRegion region,StructureFeatureManager structures,','buildSurfaceAndBedrock(WorldGenRegion region,')
 if(loader!=='forge')return
 src['ForgeItems.java']=src['ForgeItems.java']
   .replaceAll('net.minecraftforge.network.','net.minecraftforge.fmllegacy.network.')
   .replace('net.minecraftforge.server.','net.minecraftforge.fmllegacy.server.')
   .replace('net.minecraftforge.event.server.ServerStoppedEvent','net.minecraftforge.fmlserverevents.FMLServerStoppedEvent')
   .replace('net.minecraftforge.client.ClientRegistry','net.minecraftforge.fmlclient.registry.ClientRegistry')
   .replace('for(var mod:ModList.get().getMods())Items.load','for(var mod:ModList.get().getMods())if(mod.getModId().equals("modlattice_items"))Items.load')
   .replaceAll('"modlattice_items"','"ml_project_anchor"')
 for(const f in src)src[f]=src[f].replaceAll('modlattice_items:','ml_project_anchor:')
   .replaceAll('modlattice/items-v1.json','modlattice/ml_project_anchor.json')
}
