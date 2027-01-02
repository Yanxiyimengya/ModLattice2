package org.modlattice.portable;

import com.google.gson.*;
import java.io.*;
import java.util.*;
import java.util.function.BiConsumer;
import net.minecraft.block.Block;
import net.minecraft.tileentity.*;
import net.minecraft.entity.player.EntityPlayer;
import net.minecraft.inventory.InventoryHelper;
import net.minecraft.block.state.IBlockState;
import net.minecraft.util.math.BlockPos;
import net.minecraft.world.storage.loot.LootContext;
import net.minecraft.block.material.Material;
import net.minecraft.entity.passive.*;
import net.minecraft.entity.EntityCreature;
import net.minecraft.entity.SharedMonsterAttributes;
import net.minecraft.item.*;
import net.minecraft.util.*;
import net.minecraft.village.MerchantRecipe;
import net.minecraft.world.*;
import net.minecraft.world.biome.*;
import net.minecraft.world.gen.*;
import net.minecraftforge.common.*;
import net.minecraftforge.event.RegistryEvent;
import net.minecraftforge.fml.common.Mod;
import net.minecraft.creativetab.CreativeTabs; // @..12
import net.minecraftforge.fml.common.event.*; // @..12
import net.minecraftforge.fml.common.eventhandler.SubscribeEvent; // @..12
import net.minecraftforge.fml.common.registry.*; // @..12
import net.minecraft.world.dimension.*; // @13..
import net.minecraft.world.biome.provider.*; // @13..
import net.minecraft.entity.EntityType; // @13..
import net.minecraftforge.registries.ForgeRegistries; // @13..
import net.minecraftforge.eventbus.api.SubscribeEvent; // @13..

@Mod(modid="ml_project_anchor",name="ml_project_anchor",version="1.6.5",acceptedMinecraftVersions="[1.12.2]") // @..12
@Mod("ml_project_anchor") // @13..
public final class ForgeContent {
    static final String MOD="ml_project_anchor";
    static final Map<Class<?>,JsonObject> models=new LinkedHashMap<>();
    static final Map<ResourceLocation,Block> blocks=new LinkedHashMap<>();
    static final Map<Block,Machine.Plan> machines=new IdentityHashMap<>();
    static final Map<ResourceLocation,Item> items=new LinkedHashMap<>();
    static final Map<ResourceLocation,EntityType<EntityCreature>> types=new LinkedHashMap<>(); // @13..
    static JsonObject root;
    static void each(String group,BiConsumer<ResourceLocation,JsonObject> fn){
        if(root.has(group))for(JsonElement e:root.getAsJsonArray(group)){
            JsonObject s=e.getAsJsonObject();
            fn.accept(new ResourceLocation(MOD,s.get("name").getAsString()),s);
        }
    }
    @Mod.EventHandler public void pre(FMLPreInitializationEvent event){ // @..12
    public ForgeContent(){ // @13..
        try(InputStream in=ForgeContent.class.getResourceAsStream("/modlattice/"+MOD+".json")){
            root=new Gson().fromJson(new InputStreamReader(in,"UTF-8"),JsonObject.class);
            if(!MOD.equals(root.get("modId").getAsString()))throw new IllegalArgumentException(MOD);
        }catch(IOException ex){throw new UncheckedIOException(ex);}
        each("entities",(id,s)->{
            try{
                Class<?> type=Class.forName(ForgeContent.class.getName()+"$Species"+models.size());
                models.put(type,s);
            }catch(ClassNotFoundException ex){throw new IllegalStateException(ex);}
        });
        MinecraftForge.EVENT_BUS.register(this); // @..12
        if(event.getSide().isClient())Display.register(); // @..12
        net.minecraftforge.eventbus.api.IEventBus bus=net.minecraftforge.fml.javafmlmod.FMLJavaModLoadingContext.get().getModEventBus(); // @13..
        bus.register(this); // @13..
        MinecraftForge.EVENT_BUS.addListener(this::load); // @13..
        if(net.minecraftforge.fml.loading.FMLEnvironment.dist.isClient())Display.register(); // @13..
    }
    static String key(JsonObject s){return MOD+"."+s.get("name").getAsString();}
    static Item.Properties settings(JsonObject s){ // @13..
        Item.Properties p=new Item.Properties(); // @13..
        if(!s.has("tab")||!"none".equals(s.get("tab").getAsString()))p.group(ItemGroup.MISC); // @13..
        return p; // @13..
    } // @13..
    static boolean usesStorage(){
        if(root.has("blocks"))for(JsonElement b:root.getAsJsonArray("blocks"))if(b.getAsJsonObject().has("storage"))return true;
        return false;
    }
    @SubscribeEvent public void boxes(RegistryEvent.Register<TileEntityType<?>> e){ // @13..
        if(!usesStorage())return; // @13..
        ClassicBox.type=new TileEntityType<>(ClassicBox::new,null); // @13..
        e.getRegistry().register(ClassicBox.type.setRegistryName(new ResourceLocation(MOD,"storage"))); // @13..
    } // @13..
    @SubscribeEvent public void blocks(RegistryEvent.Register<Block> e){
        if(usesStorage())GameRegistry.registerTileEntity(ClassicBox.class,new ResourceLocation(MOD,"storage")); // @..12
        each("blocks",(id,s)->{
            float strength=s.get("strength").getAsFloat(),resistance=s.get("resistance").getAsFloat();
            int light=s.get("light").getAsInt();
            ResourceLocation drops=new ResourceLocation(MOD,"blocks/"+s.get("name").getAsString());
            JsonObject box=s.getAsJsonObject("storage");
            Block b=new Block(Material.ROCK){ // @..12
            Block b=new Block(Block.Properties.create(Material.ROCK).hardnessAndResistance(strength,resistance).lightValue(light).slipperiness(s.get("slipperiness").getAsFloat())){ // @13..
                @Override public boolean hasTileEntity(IBlockState state){return box!=null;}
                @Override public TileEntity createTileEntity(World w,IBlockState state){return box==null?null:new ClassicBox(box.get("rows").getAsInt());} // @..12
                @Override public TileEntity createTileEntity(IBlockState state,IBlockReader w){return box==null?null:new ClassicBox(box.get("rows").getAsInt());} // @13..
                @Override public boolean onBlockActivated(World w,BlockPos p,IBlockState state,EntityPlayer player,EnumHand hand,EnumFacing face,float x,float y,float z){ // @..12
                @Override public boolean onBlockActivated(IBlockState state,World w,BlockPos p,EntityPlayer player,EnumHand hand,EnumFacing face,float x,float y,float z){ // @13..
                    if(box==null||!box.get("open").getAsBoolean())return false;
                    if(!w.isRemote&&w.getTileEntity(p) instanceof ClassicBox)player.displayGUIChest((ClassicBox)w.getTileEntity(p));
                    return true;
                }
                @Override public void breakBlock(World w,BlockPos p,IBlockState state){ // @..12
                @Override public void onReplaced(IBlockState state,World w,BlockPos p,IBlockState next,boolean moving){ // @13..
                    if(next.getBlock()==this)return; // @13..
                    if(box!=null&&!w.isRemote&&w.getTileEntity(p) instanceof ClassicBox){
                        ClassicBox inv=(ClassicBox)w.getTileEntity(p);
                        InventoryHelper.dropInventoryItems(w,p,inv);
                        inv.clear();
                    }
                    super.breakBlock(w,p,state); // @..12
                    super.onReplaced(state,w,p,next,moving); // @13..
                }
                @Override public void getDrops(NonNullList<ItemStack> list,IBlockAccess level,BlockPos pos,IBlockState state,int fortune){ // @..12
                    if(level instanceof WorldServer){ // @..12
                        WorldServer w=(WorldServer)level; // @..12
                        list.addAll(w.getLootTableManager().getLootTableFromLocation(drops).generateLootForPools(w.rand,new LootContext.Builder(w).withLuck(fortune).build())); // @..12
                    }else super.getDrops(list,level,pos,state,fortune); // @..12
                } // @..12
            }.setTranslationKey(key(s)).setHardness(strength).setResistance(resistance/3).setLightLevel(light/15f); // @..12
            b.slipperiness=s.get("slipperiness").getAsFloat(); // @..12
                @Override public void dropBlockAsItemWithChance(IBlockState state,World level,BlockPos pos,float chance,int fortune){ // @13..
                    if(!(level instanceof WorldServer))return; // @13..
                    LootContext context=new LootContext.Builder((WorldServer)level).withPosition(pos).withLuck(fortune).build(); // @13..
                    for(ItemStack stack:level.getServer().getLootTableManager().getLootTableFromLocation(drops).generateLootForPools(level.rand,context)) // @13..
                        if(level.rand.nextFloat()<=chance)spawnAsEntity(level,pos,stack); // @13..
                } // @13..
            }; // @13..
            blocks.put(id,b);
            Machine.Plan plan=Machine.Plan.from(box);
            if(plan!=null)machines.put(b,plan);
            e.getRegistry().register(b.setRegistryName(id));
        });
    }
    static void put(ResourceLocation id,Item item,JsonObject spec){
        if(!spec.has("tab")||!"none".equals(spec.get("tab").getAsString()))item.setCreativeTab(CreativeTabs.MISC); // @..12
        item.setTranslationKey(key(spec)); // @..12
        items.put(id,item.setRegistryName(id));
    }
    @SubscribeEvent public void items(RegistryEvent.Register<Item> e){
        each("blocks",(id,s)->put(id,new ItemBlock(blocks.get(id)),s)); // @..12
        each("blocks",(id,s)->put(id,new ItemBlock(blocks.get(id),settings(s)),s)); // @13..
        each("items",(id,s)->{
            Item item;
            int count=s.get("stack").getAsInt();
            if(s.has("food")){
                JsonObject f=s.getAsJsonObject("food");
                int amount=f.get("nutrition").getAsInt();float sat=f.get("saturation").getAsFloat();
                ItemFood food=new ItemFood(amount,sat,false){ // @..12
                ItemFood food=new ItemFood(amount,sat,false,settings(s).maxStackSize(count)){ // @13..
                    @Override public int getMaxItemUseDuration(ItemStack stack){return Math.max(1,Math.round(f.get("seconds").getAsFloat()*20));}
                };
                if(f.get("always").getAsBoolean())food.setAlwaysEdible();
                item=food;
            }else item=new Item(); // @..12
            }else item=new Item(settings(s).maxStackSize(count)); // @13..
            item.setMaxStackSize(count); // @..12
            put(id,item,s);
        });
        models.forEach((type,s)->{ // @13..
            if(!s.has("spawnEgg"))return; // @13..
            ResourceLocation id=new ResourceLocation(MOD,s.get("name").getAsString()); // @13..
            put(new ResourceLocation(MOD,s.get("spawnEgg").getAsString()),new ItemSpawnEgg(entity(id,type.asSubclass(EntityCreature.class)),0x2c7568,0xbfea55,settings(s)),s); // @13..
        }); // @13..
        items.values().forEach(item->e.getRegistry().register(item));
    }
    public static final class Species extends EntityCreature {
        public Species(World w){
            super(w); // @..12
            super(types.get(new ResourceLocation(MOD,models.get(Species.class).get("name").getAsString())),w); // @13..
            JsonObject s=models.get(getClass());
            setSize(s.get("width").getAsFloat(),s.get("height").getAsFloat());
            getEntityAttribute(SharedMonsterAttributes.MAX_HEALTH).setBaseValue(s.get("health").getAsDouble());
            getEntityAttribute(SharedMonsterAttributes.MOVEMENT_SPEED).setBaseValue(s.get("speed").getAsDouble());
            setHealth(getMaxHealth());
            if(s.has("float"))tasks.addTask(0,new net.minecraft.entity.ai.EntityAISwimming(this));
            if(s.has("stroll"))tasks.addTask(5,new net.minecraft.entity.ai.EntityAIWander(this,s.get("stroll").getAsDouble()));
            if(s.has("look"))tasks.addTask(6,new net.minecraft.entity.ai.EntityAIWatchClosest(this,EntityPlayer.class,s.get("look").getAsFloat()));
        }
        @Override protected ResourceLocation getLootTable(){
            return new ResourceLocation(MOD,"entities/"+models.get(getClass()).get("name").getAsString());
        }
    }
    @SubscribeEvent public void entities(RegistryEvent.Register<EntityEntry> e){ // @..12
    @SubscribeEvent public void entities(RegistryEvent.Register<EntityType<?>> e){ // @13..
        int index=0;
        for(Map.Entry<Class<?>,JsonObject> entry:models.entrySet()){
            JsonObject s=entry.getValue();
            ResourceLocation id=new ResourceLocation(MOD,s.get("name").getAsString());
            Class<? extends EntityCreature> type=entry.getKey().asSubclass(EntityCreature.class);
            EntityEntryBuilder<EntityCreature> b=EntityEntryBuilder.<EntityCreature>create().entity(type).id(id,index++).name(key(s)).tracker(80,3,true); // @..12
            if(s.has("spawnEgg"))b.egg(0x2c7568,0xbfea55); // @..12
            e.getRegistry().register(b.build()); // @..12
            e.getRegistry().register(entity(id,type).setRegistryName(id)); // @13..
        }
    }
    static EntityType<EntityCreature> entity(ResourceLocation id,Class<? extends EntityCreature> type){ // @13..
        return types.computeIfAbsent(id,key->EntityType.Builder.<EntityCreature>create(type,w->{ // @13..
            try{return type.getConstructor(World.class).newInstance(w);}catch(ReflectiveOperationException ex){throw new IllegalStateException(ex);} // @13..
        }).tracker(80,3,true).build(key.toString())); // @13..
    } // @13..
    @Mod.EventHandler public void init(FMLInitializationEvent event){ // @..12
    @SubscribeEvent public void init(net.minecraftforge.fml.event.lifecycle.FMLCommonSetupEvent event){ // @13..
        each("trades",(id,s)->{
            ForgeRegistries.VILLAGER_PROFESSIONS.getValue(new ResourceLocation("minecraft:farmer")).getCareer(0)
                .addTrade(s.get("level").getAsInt(),(villager,list,random)->list.add(new MerchantRecipe(
                    stack(s,"buy","price"),ItemStack.EMPTY,stack(s,"sell","count"),0,s.get("uses").getAsInt())));
        });
        each("dimensions",(id,s)->{ // @..12
            int index=DimensionManager.getNextFreeDimId(); // @..12
            DimensionType type=DimensionType.register(id.toString(),"_ml"+index,index,Provider.class,false); // @..12
            worlds.put(index,s);DimensionManager.registerDimension(index,type); // @..12
        }); // @..12
    }
    static ItemStack stack(JsonObject s,String key,String count){
        Item item=ForgeRegistries.ITEMS.getValue(new ResourceLocation(s.get(key).getAsString()));
        return new ItemStack(item,s.get(count).getAsInt(),s.has(key+"Data")?s.get(key+"Data").getAsInt():0); // @..12
        return new ItemStack(item,s.get(count).getAsInt()); // @13..
    }
    @SubscribeEvent public void biomes(RegistryEvent.Register<Biome> e){
        each("biomes",(id,s)->{
            float rain=s.get("downfall").getAsFloat(),temp=s.get("temperature").getAsFloat();
            Biome b=new Biome(new Biome.BiomeProperties(id.toString()).setTemperature(temp).setRainfall(rain)){}; // @..12
            Biome b=new Biome(new Biome.BiomeBuilder().surfaceBuilder(net.minecraft.init.Biomes.PLAINS.getSurfaceBuilder()) // @13..
                .precipitation(Biome.RainType.RAIN).category(Biome.Category.PLAINS).depth(.125f).scale(.05f) // @13..
                .temperature(temp).downfall(rain).waterColor(4159204).waterFogColor(329011).parent(null)){}; // @13..
            e.getRegistry().register(b.setRegistryName(id));
        });
    }
    static final Map<Integer,JsonObject> worlds=new HashMap<>(); // @..12
    public static final class Provider extends WorldProviderSurface { // @..12
        @Override public DimensionType getDimensionType(){return DimensionManager.getProviderType(getDimension());} // @..12
        JsonObject spec(){return worlds.get(getDimension());} // @..12
        @Override protected void init(){super.init();biomeProvider=new BiomeProviderSingle(biome(spec()));} // @..12
        @Override public IChunkGenerator createChunkGenerator(){ // @..12
            JsonObject s=spec();FlatGeneratorInfo settings=new FlatGeneratorInfo(); // @..12
            settings.setBiome(Biome.getIdForBiome(biome(s))); // @..12
    @SubscribeEvent public void dimensions(RegistryEvent.Register<ModDimension> event){ // @13..
        each("dimensions",(id,s)->event.getRegistry().register(new ModDimension(){ // @13..
            public java.util.function.Function<DimensionType,Dimension> getFactory(){ // @13..
                return type->new OverworldDimension(type){ // @13..
                    @Override public net.minecraft.world.gen.IChunkGenerator<?> createChunkGenerator(){ // @13..
                        FlatGenSettings settings=new FlatGenSettings();settings.setBiome(biome(s)); // @13..
            for(JsonElement raw:s.getAsJsonArray("layers")){
                JsonObject layer=raw.getAsJsonObject();
                Block block=ForgeRegistries.BLOCKS.getValue(new ResourceLocation(layer.get("block").getAsString()));
                int height=layer.get("height").getAsInt();
                settings.getFlatLayers().add(new FlatLayerInfo(3,height,block,layer.has("data")?layer.get("data").getAsInt():0)); // @..12
                settings.getFlatLayers().add(new FlatLayerInfo(height,block)); // @13..
            }
            settings.updateLayers();
            return new ChunkGeneratorFlat(world,world.getSeed(),false,settings.toString()); // @..12
                        return new ChunkGeneratorFlat(world,new SingleBiomeProvider(new SingleBiomeProviderSettings().setBiome(biome(s))),settings); // @13..
                    } // @13..
                }; // @13..
            } // @13..
        }.setRegistryName(id))); // @13..
    } // @13..
    public void load(net.minecraftforge.event.world.RegisterDimensionsEvent event){ // @13..
        each("dimensions",(id,s)->{if(!DimensionManager.getRegistry().containsKey(id)) // @13..
            DimensionManager.registerDimension(id,ForgeRegistries.MOD_DIMENSIONS.getValue(id),null);}); // @13..
        } // @..12
    }
    static Biome biome(JsonObject s){return ForgeRegistries.BIOMES.getValue(new ResourceLocation(s.get("biome").getAsString()));}
}
