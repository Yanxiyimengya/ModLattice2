package org.modlattice.verify;

import java.util.*;
import java.io.*;
import java.lang.reflect.Field;
import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.fabricmc.fabric.api.event.lifecycle.v1.ServerTickEvents;
import net.minecraft.client.MinecraftClient;
import net.minecraft.client.gui.screen.*;
import net.minecraft.client.gui.widget.ButtonWidget;
import net.minecraft.client.render.entity.*;
import net.minecraft.client.util.*;
import net.minecraft.block.*;
import net.minecraft.item.*;
import net.minecraft.entity.*;
import net.minecraft.entity.mob.MobEntity;
import net.minecraft.entity.passive.PassiveEntity;
import net.minecraft.util.Hand;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.world.ServerWorld;
import net.minecraft.util.Identifier;
import net.minecraft.util.math.BlockPos;
import net.minecraft.loot.LootTable;
import net.minecraft.village.*;
import net.minecraft.util.registry.Registry; // @..19
import net.minecraft.registry.*; // @20..

/** Test mod only. Runs in a fresh instance without launcher profiles or existing worlds. */
public final class Check implements ClientModInitializer {
    volatile int entity=-1;
    volatile boolean done;
    int ticks,frames;
    long firstFrame;
    double min=Double.POSITIVE_INFINITY,max=Double.NEGATIVE_INFINITY;
    Screen previous;
    static Identifier id(String name){
        return new Identifier("mlsugar",name); // @..20
        return Identifier.of("mlsugar",name); // @21..
    }
    static void log(String text){System.out.println("[MLCHECK] "+text);}
    static void require(boolean ok,String test){
        if(!ok)throw new AssertionError(test);
        log("PASS "+test);
    }
    void server(MinecraftServer server){
        if(server.getPlayerManager().getPlayerList().isEmpty()||done||entity>=0)return;
        if(++ticks<24)return;
        net.minecraft.server.network.ServerPlayerEntity player=server.getPlayerManager().getPlayerList().get(0);
        ServerWorld world=(ServerWorld)player.getEntityWorld(); // @..15
        ServerWorld world=server.getOverworld(); // @16..
        Item item=Registry.ITEM.get(id("berry")); // @..19
        Block block=Registry.BLOCK.get(id("block1")); // @..19
        EntityType<?> type=Registry.ENTITY_TYPE.get(id("entity1")); // @..19
        Item item=Registries.ITEM.get(id("berry")); // @20..
        Block block=Registries.BLOCK.get(id("block1")); // @20..
        EntityType<?> type=Registries.ENTITY_TYPE.get(id("entity1")); // @20..
        require(item!=Items.AIR&&new ItemStack(item,3).getCount()==3,"item");
        require(server.getRecipeManager().get(id("recipe1")).isPresent(),"recipe"); // @..20
        require(server.getRecipeManager().get(RegistryKey.of(RegistryKeys.RECIPE,id("recipe1"))).isPresent(),"recipe"); // @21..
        boolean trade=false;
        for(TradeOffers.Factory factory:TradeOffers.PROFESSION_TO_LEVELED_TRADE.get(VillagerProfession.FARMER).get(1)){
            TradeOffer offer=factory.create(player,world.getRandom());
            if(offer!=null&&offer.getSellItem().getItem()==item&&offer.getSellItem().getCount()==3)trade=true;
        }
        require(trade,"trade");
        for(String path:Arrays.asList("event","blocks/block1","entities/entity1")){
            LootTable table=server.getLootManager().getSupplier(id(path)); // @..15
            LootTable table=server.getLootManager().getTable(id(path)); // @16..19
            LootTable table=server.getLootManager().getLootTable(id(path)); // @20..20
            LootTable table=server.getReloadableRegistries().getLootTable(RegistryKey.of(RegistryKeys.LOOT_TABLE,id(path))); // @21..
            require(table!=LootTable.EMPTY,"loot "+path);
        }
        boolean dimension=false;
        for(ServerWorld d:server.getWorlds())if(id("dimension1").equals(net.minecraft.world.dimension.DimensionType.getId(d.dimension.getType()))){ // @..15
            d.getBlockState(new BlockPos(0,72,0)); // @..15
            dimension=true; // @..15
        } // @..15
        for(ServerWorld d:server.getWorlds())if(d.getRegistryKey().getValue().equals(id("dimension1"))){ // @16..
            d.getBlockState(new BlockPos(0,72,0)); // @16..
            dimension=true; // @16..
        } // @16..
        require(dimension,"dimension");
        int x=(int)player.getPos().x,z=(int)player.getPos().z;
        int y=215;
        for(int a=-4;a<=4;a++)for(int b=-3;b<=6;b++)
            world.setBlockState(new BlockPos(x+a,y-1,z+b),Blocks.SMOOTH_STONE.getDefaultState());
        player.networkHandler.requestTeleport(x+.5,y,z+.5,0,15);
        BlockPos pos=new BlockPos(x-1,y,z+3);
        world.setBlockState(pos,block.getDefaultState());
        require(block!=Blocks.AIR&&world.getBlockState(pos).getBlock()==block&&block.asItem()!=Items.AIR,"block");
        Entity mob=type.create(world); // @..20
        Entity mob=type.create(world,SpawnReason.COMMAND); // @21..
        mob.refreshPositionAndAngles(x+1.3,y,z+3.7,180,0);
        require(mob instanceof MobEntity&&!(mob instanceof PassiveEntity),"non-breedable custom mob");
        ((MobEntity)mob).setAiDisabled(true);
        require(world.spawnEntity(mob)&&mob.getType()==type,"mob");
        EntityType<?> blankType=Registry.ENTITY_TYPE.get(id("blank")); // @..19
        EntityType<?> blankType=Registries.ENTITY_TYPE.get(id("blank")); // @20..
        Item egg=Registry.ITEM.get(id("blank_spawn_egg")); // @..19
        Item egg=Registries.ITEM.get(id("blank_spawn_egg")); // @20..
        Entity blank=blankType.create(world); // @..20
        Entity blank=blankType.create(world,SpawnReason.COMMAND); // @21..
        require(blank instanceof MobEntity&&!(blank instanceof PassiveEntity)&&blank.getType()==blankType&&egg!=Items.AIR,"empty species");
        blank.refreshPositionAndAngles(x+2.5,y,z+3.7,180,0);
        require(world.spawnEntity(blank),"empty spawn");
        ItemStack held=player.getMainHandStack();
        try{
            player.setStackInHand(Hand.MAIN_HAND,new ItemStack(egg,2));
            require(!blank.interact(player,Hand.MAIN_HAND),"egg ignored"); // @..15
            require(blank.interact(player,Hand.MAIN_HAND)==net.minecraft.util.ActionResult.PASS,"egg ignored"); // @16..
            require(player.getMainHandStack().getCount()==2,"egg retained");
            require(world.getOtherEntities(blank,blank.getBoundingBox().expand(1.0),e->e instanceof net.minecraft.entity.passive.PigEntity).isEmpty(),"no pig offspring"); // @16..
        }finally{player.setStackInHand(Hand.MAIN_HAND,held);}
        entity=mob.getEntityId(); // @..16
        entity=mob.getId(); // @17..
    }
    static Object field(Object obj,String key)throws Exception{
        Field f=obj.getClass().getDeclaredField(key);
        f.setAccessible(true);
        return f.get(obj);
    }
    void client(MinecraftClient mc)throws Exception{
        if(mc.getOverlay()!=null)return;
        Screen s=mc.currentScreen;
        if(s!=null&&s!=previous&&entity<0){
            boolean experimental=s instanceof ConfirmScreen&&previous instanceof net.minecraft.client.gui.screen.world.CreateWorldScreen;
            previous=s;
            String title=s.getClass().getName();
            log("screen "+title);
            for(Object widget:s.children())if(widget instanceof ButtonWidget){
                ButtonWidget b=(ButtonWidget)widget;
                String name=b.getMessage(); // @..15
                String name=b.getMessage().getString(); // @16..
                log("button "+name);
                if(b.active&&b.visible&&(experimental&&name.equals("Yes")||Arrays.asList("Singleplayer","Create New World","Proceed","Proceed to main menu","Continue","Done","Create World","I know what I'm doing!").contains(name))){
                    b.onPress();return;
                }
            }
        }
        if(entity<0||mc.world==null||mc.player==null||s!=null)return;
        Entity e=mc.world.getEntityById(entity);
        if(e==null)return;
        Object render=mc.getEntityRenderManager().getRenderer(e); // @..15
        Object render=mc.getEntityRenderDispatcher().getRenderer(e); // @16..
        Object rig=((MobEntityRenderer)render).getModel(); // @..20
        rig=((Map<?,?>)field(rig,"variants")).get(e.getType()); // @..14
        Object m=field(rig,"current"); // @..20
        Object m=((Map<?,?>)field(render,"players")).get(e); // @21..
        if(m==null)return;
        double angle=((double[])field(m,"pose"))[4];
        min=Math.min(angle,min);max=Math.max(angle,max);
        // Client chunk meshing is asynchronous and may finish after the first mob frames.
        if(frames++==0)firstFrame=System.nanoTime();
        if(frames<50||max-min<15||System.nanoTime()-firstFrame<6_000_000_000L)return;
        require(true,"render motion "+min+" .. "+max);
        File dir=new File(".");
        ScreenshotUtils.method_1662(dir,"result.png",mc.window.getFramebufferWidth(),mc.window.getFramebufferHeight(),mc.getFramebuffer(),t->{}); // @..14
        ScreenshotUtils.saveScreenshot(dir,"result.png",mc.getWindow().getFramebufferWidth(),mc.getWindow().getFramebufferHeight(),mc.getFramebuffer(),t->{}); // @15..16
        ScreenshotRecorder.saveScreenshot(dir,"result.png",mc.getFramebuffer(),t->{}); // @17..
        done=true;
        log("COMPLETE");
        mc.scheduleStop();
    }
    void fail(Throwable t){done=true;t.printStackTrace();log("FAILED "+t);}
    @Override public void onInitializeClient(){
        ClientTickEvents.END_CLIENT_TICK.register(mc->{
            if(!done)try{client(mc);}catch(Throwable t){fail(t);}
        });
        ServerTickEvents.END_SERVER_TICK.register(server->{
            if(!done)try{server(server);}catch(Throwable t){fail(t);}
        });
        log("started");
    }
}
