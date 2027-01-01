package org.modlattice.portable;

import com.google.gson.*;
import java.util.*;
import net.minecraft.block.state.IBlockState;
import net.minecraft.world.*;
import net.minecraft.world.chunk.*;
import net.minecraft.world.gen.*;
import net.minecraft.util.ResourceLocation;
import net.minecraft.util.math.BlockPos;
import net.minecraft.world.biome.Biome;
import net.minecraft.world.biome.provider.SingleBiomeProvider; // @13..
import net.minecraft.world.biome.provider.SingleBiomeProviderSettings; // @13..
import net.minecraftforge.registries.ForgeRegistries; // @13..
import net.minecraftforge.fml.common.registry.ForgeRegistries; // @..12

// Keep the engine's biome, lighting and chunk lifecycle. Replace the column filler.
final class Terrain extends ChunkGeneratorFlat {
    private final Biome biome;
    private final World source; // @..12
    @Override public Chunk generateChunk(int cx,int cz){ // @..12
        ChunkPrimer buffer=new ChunkPrimer(); // @..12
        fill(cx,cz,(x,y,z,block)->buffer.setBlockState(x,y,z,block)); // @..12
        Chunk chunk=new Chunk(source,buffer,cx,cz); // @..12
        Arrays.fill(chunk.getBiomeArray(),(byte)Biome.getIdForBiome(biome)); // @..12
        chunk.generateSkylightMap(); // @..12
        return chunk; // @..12
    } // @..12
    @Override public void func_202100_a(int x,int z,IChunk chunk){ // @13..
        BlockPos.MutableBlockPos cursor=new BlockPos.MutableBlockPos(); // @13..
        int cx=chunk.getPos().x,cz=chunk.getPos().z; // @13..
        fill(cx,cz,(a,y,b,block)->chunk.setBlockState(cursor.setPos(cx*16+a,y,cz*16+b),block,false)); // @13..
    } // @13..
    private interface Output {void write(int x,int y,int z,IBlockState block);}
    private void fill(int cx,int cz,Output output){
        IBlockState[] column=new IBlockState[depth];
        for(int x=0;x<16;x++)for(int z=0;z<16;z++){
            int top=column(cx*16+x,cz*16+z,column);
            for(int y=top;y>=0;y--){
                if(column[y]!=null)output.write(x,y,z,column[y]);
                column[y]=null;
            }
        }
    }
    private static IBlockState block(JsonObject object,String key){
        ResourceLocation id=new ResourceLocation(object.get(key).getAsString());
        net.minecraft.block.Block b=Objects.requireNonNull(ForgeRegistries.BLOCKS.getValue(id),id.toString());
        if(object.has(key+"Data"))return b.getStateFromMeta(object.get(key+"Data").getAsInt()); // @..12
        return b.getDefaultState();
    }
    // SHARED_FIELDS
    Terrain(World world,FlatGeneratorInfo settings,JsonObject s){ // @..12
        super(world,world.getSeed(),false,settings.toString()); // @..12
        source=world; // @..12
    Terrain(World world,FlatGenSettings settings,JsonObject s){ // @13..
        super(world,new SingleBiomeProvider(new SingleBiomeProviderSettings().setBiome(ForgeContent.biome(s))),settings); // @13..
        biome=ForgeContent.biome(s);
        int min=0,depth=256;
        boolean decorate=false,structures=false;
        JsonObject p=s.getAsJsonObject("terrain");
        // SHARED_SAMPLER
}
