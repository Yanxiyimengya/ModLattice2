package org.modlattice.verify;
import java.io.*;
import java.util.*;
import net.minecraft.server.MinecraftServer;
import net.minecraft.client.Minecraft;
import net.minecraft.client.renderer.entity.*;
import net.minecraft.world.*;
import net.minecraft.world.storage.loot.LootTable;
import net.minecraft.util.*;
import net.minecraft.util.math.BlockPos;
import net.minecraft.item.*;
import net.minecraft.init.*;
import net.minecraft.entity.*;
import net.minecraft.entity.player.EntityPlayerMP;
import net.minecraft.village.*;
import net.minecraftforge.common.*;
import net.minecraftforge.fml.common.Mod;
import net.minecraftforge.fml.common.eventhandler.SubscribeEvent; // @..12
import net.minecraftforge.fml.common.gameevent.TickEvent;
import net.minecraftforge.fml.common.registry.ForgeRegistries; // @..12
import net.minecraftforge.eventbus.api.SubscribeEvent; // @13..
import net.minecraftforge.registries.ForgeRegistries; // @13..

@Mod(modid="mlcheck",name="ML Check",version="1.0.0") // @..12
@Mod("mlcheck") // @13..
public final class Check {
    boolean started;
    volatile int entity=-1;
    volatile boolean done;
    volatile boolean answered;
    net.minecraft.client.settings.KeyBinding key;
    int elapsed;
    int ticks,frames;
    double min=Double.POSITIVE_INFINITY,max=Double.NEGATIVE_INFINITY;
    static ResourceLocation id(String path){return new ResourceLocation("mlsugar",path);}
    static void log(String s){System.out.println("[MLCHECK] "+s);}
    static void require(boolean value,String s){if(!value)throw new AssertionError(s);log("PASS "+s);}
    static Object field(Object obj,String name)throws Exception{
        java.lang.reflect.Field f=obj.getClass().getDeclaredField(name);f.setAccessible(true);return f.get(obj);
    }
    @Mod.EventHandler public void init(net.minecraftforge.fml.common.event.FMLInitializationEvent e){ // @..12
    public Check(){ // @13..
        MinecraftForge.EVENT_BUS.register(this);log("started");
    }
    void fail(Throwable t){done=true;t.printStackTrace();log("FAILED "+t);}
    @SubscribeEvent public void server(TickEvent.ServerTickEvent e){
        if(done||answered||e.phase!=TickEvent.Phase.END)return;
        try{
            MinecraftServer server=net.minecraftforge.fml.common.FMLCommonHandler.instance().getMinecraftServerInstance(); // @..12
            MinecraftServer server=net.minecraftforge.fml.server.ServerLifecycleHooks.getCurrentServer(); // @13..
            if(server==null||server.getPlayerList().getPlayers().isEmpty()||++ticks<30)return;
            EntityPlayerMP player=server.getPlayerList().getPlayers().get(0);
            if(entity>=0){
                if(++elapsed>300)throw new AssertionError("Timeout, player tags "+player.getTags());
                if(player.getTags().containsAll(Arrays.asList("ml_spawn","ml_key","ml_reply","ml_command"))){
                    require(true,"playerSpawn, command, key, client-server-client-server "+player.getTags());
                    // 1.13.2 can exit the client without waiting for the integrated
                    // server's last save. Flush on its own thread before shutdown.
                    if(player.getTags().contains("ml_storage")){ // @13..
                        player.getServerWorld().saveAllChunks(true,null); // @13..
                        player.getServerWorld().flushToDisk(); // @13..
                    } // @13..
                    answered=true;
                }
                return;
            }
            WorldServer world=player.getServerWorld();
            Item item=ForgeRegistries.ITEMS.getValue(id("berry"));
            require(item!=null&&item!=Items.AIR&&new ItemStack(item,3).getCount()==3,"item");
            require(ForgeRegistries.RECIPES.containsKey(id("recipe1")),"recipe"); // @..12
            require(server.getRecipeManager().getRecipe(id("recipe1"))!=null,"recipe"); // @13..
            boolean trade=false;
            MerchantRecipeList offers=new MerchantRecipeList();
            for(net.minecraft.entity.passive.EntityVillager.ITradeList factory:ForgeRegistries.VILLAGER_PROFESSIONS
                    .getValue(new ResourceLocation("minecraft:farmer")).getCareer(0).getTrades(0)){
                factory.addMerchantRecipe(null,offers,world.rand);
            }
            for(MerchantRecipe offer:offers)if(offer.getItemToSell().getItem()==item&&offer.getItemToSell().getCount()==3)trade=true;
            require(trade,"trade");
            for(String path:Arrays.asList("event","blocks/block1","entities/entity1")){
                LootTable table=world.getLootTableManager().getLootTableFromLocation(id(path)); // @..12
                LootTable table=server.getLootTableManager().getLootTableFromLocation(id(path)); // @13..
                require(table!=LootTable.EMPTY_LOOT_TABLE,"loot "+path);
            }
            boolean dimension=false;
            for(int index:DimensionManager.getStaticDimensionIDs()){ // @..12
                if(!DimensionManager.getProviderType(index).getName().equals("mlsugar:dimension1"))continue; // @..12
                WorldServer target=server.getWorld(index); // @..12
            if(DimensionManager.getRegistry().containsKey(id("dimension1"))){ // @13..
                WorldServer target=server.getWorld(DimensionManager.getRegistry().get(id("dimension1"))); // @13..
                target.getBlockState(new BlockPos(0,72,0));
                dimension=true;
            }
            require(dimension,"dimension");
            WorldServer islands=null;
            for(int index:DimensionManager.getStaticDimensionIDs())if(DimensionManager.getProviderType(index).getName().equals("mlsugar:isles"))islands=server.getWorld(index); // @..12
            islands=server.getWorld(DimensionManager.getRegistry().get(id("isles"))); // @13..
            islands.getBlockState(new BlockPos(0,64,0));
            require(islands.getChunkProvider().chunkGenerator.getClass().getName().equals("org.modlattice.portable.p_mlsugar.Terrain"),"custom terrain");
            require(world.createExplosion(null,0,200,0,0f,false)!=null,"explosion");
            server.getCommandManager().executeCommand(player,"mlsugar:check"); // @..12
            server.getCommandManager().handleCommand(player.getCommandSource(),"mlsugar:check"); // @13..
            int x=(int)player.posX,z=(int)player.posZ,y=215;
            for(int a=-4;a<=4;a++)for(int b=-3;b<=6;b++)world.setBlockState(new BlockPos(x+a,y-1,z+b),Blocks.STONE.getDefaultState());
            player.connection.setPlayerLocation(x+.5,y,z+.5,0,15);
            BlockPos pos=new BlockPos(x-1,y,z+3);
            net.minecraft.block.Block block=ForgeRegistries.BLOCKS.getValue(id("block1"));
            world.setBlockState(pos,block.getDefaultState());
            require(block!=Blocks.AIR&&world.getBlockState(pos).getBlock()==block,"block");
            Entity mob=ForgeRegistries.ENTITIES.getValue(id("entity1")).newInstance(world); // @..12
            Entity mob=ForgeRegistries.ENTITIES.getValue(id("entity1")).create(world); // @13..
            require(mob instanceof EntityCreature&&!(mob instanceof EntityAgeable),"non-breedable custom mob");
            Entity blank=ForgeRegistries.ENTITIES.getValue(id("blank")).newInstance(world); // @..12
            Entity blank=ForgeRegistries.ENTITIES.getValue(id("blank")).create(world); // @13..
            require(blank instanceof EntityCreature&&!(blank instanceof EntityAgeable),"empty species");
            blank.setLocationAndAngles(x+2.5,y,z+3.7,180,0);
            require(world.spawnEntity(blank),"empty spawn");
            ItemStack held=player.getHeldItem(EnumHand.MAIN_HAND);
            try{
                ItemStack egg=new ItemStack(Items.SPAWN_EGG,2); // @..12
                ItemMonsterPlacer.applyEntityIdToItemStack(egg,id("blank")); // @..12
                ItemStack egg=new ItemStack(ForgeRegistries.ITEMS.getValue(id("blank_spawn_egg")),2); // @13..
                player.setHeldItem(EnumHand.MAIN_HAND,egg);
                require(!blank.processInitialInteract(player,EnumHand.MAIN_HAND)&&egg.getCount()==2,"egg ignored");
            }finally{player.setHeldItem(EnumHand.MAIN_HAND,held);}
            mob.setLocationAndAngles(x+1.3,y,z+3.7,180,0);
            ((EntityLiving)mob).setNoAI(true);
            require(world.spawnEntity(mob),"mob");
            entity=mob.getEntityId();
        }catch(Throwable t){fail(t);}
    }
    @SubscribeEvent public void client(TickEvent.ClientTickEvent e){
        if(done||e.phase!=TickEvent.Phase.END)return;
        try{
            Minecraft mc=Minecraft.getMinecraft(); // @..12
            Minecraft mc=Minecraft.getInstance(); // @13..
            if(!started&&mc.currentScreen instanceof net.minecraft.client.gui.GuiMainMenu){
                started=true;log("start world");
                mc.launchIntegratedServer("Check","Check",new WorldSettings(2027L,GameType.CREATIVE,true,false,WorldType.FLAT));
            }
            if(entity<0||mc.world==null||mc.currentScreen!=null)return;
            if(key==null){
                for(var binding:mc.gameSettings.keyBindings)if(binding.getKeyDescription().equals("key.modlattice.mlsugar.mlsugar/check"))key=binding;
                require(key!=null,"key mapping");
                net.minecraft.client.settings.KeyBinding.setKeyBindState(key.getKeyCode(),true); // @..12
                net.minecraft.client.settings.KeyBinding.setKeyBindState(key.getKey(),true); // @13..
                return;
            }
            net.minecraft.client.settings.KeyBinding.setKeyBindState(key.getKeyCode(),false); // @..12
            net.minecraft.client.settings.KeyBinding.setKeyBindState(key.getKey(),false); // @13..
            if(!answered)return;
            Entity actor=mc.world.getEntityByID(entity);
            if(actor==null)return;
            Object renderer=mc.getRenderManager().getEntityRenderObject(actor);
            Object rig=((RenderLivingBase)renderer).getMainModel();
            if(frames==0&&min==Double.POSITIVE_INFINITY){log("client "+actor.getClass()+" "+rig.getClass());min=1e6;}
            Object motion=field(rig,"current");
            if(motion==null)return;
            double angle=((double[])field(motion,"pose"))[4];
            min=Math.min(min,angle);max=Math.max(max,angle);
            if(++frames<130||max-min<15)return;
            require(true,"render motion "+min+" .. "+max);
            ScreenShotHelper.saveScreenshot(new File("."),"result.png",mc.displayWidth,mc.displayHeight,mc.getFramebuffer()); // @..12
            ScreenShotHelper.saveScreenshot(new File("."),"result.png",960,540,mc.getFramebuffer(),s->{}); // @13..
            done=true;log("COMPLETE");mc.shutdown();
        }catch(Throwable t){fail(t);}
    }
}
