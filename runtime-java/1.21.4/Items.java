package org.modlattice.items;

import com.google.gson.*;
import java.io.*;
import java.nio.file.*;
import java.util.*;
import java.util.function.*;

import net.minecraft.core.registries.*;
import net.minecraft.resources.*;
import net.minecraft.core.particles.SimpleParticleType;
import net.minecraft.network.chat.Component;
import net.minecraft.world.entity.*;
import net.minecraft.world.entity.ai.attributes.*;
import net.minecraft.world.entity.npc.VillagerTrades;
import net.minecraft.world.food.FoodProperties;
import net.minecraft.world.item.*;
import net.minecraft.world.item.component.Consumables;
import net.minecraft.world.item.trading.*;
import net.minecraft.core.BlockPos;
import net.minecraft.world.level.BlockGetter;
import net.minecraft.world.level.Level;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.phys.shapes.CollisionContext;
import net.minecraft.world.phys.shapes.Shapes;
import net.minecraft.world.phys.shapes.VoxelShape;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.material.MapColor;
import net.minecraft.world.level.block.state.BlockBehaviour;

/** Shared registry-independent descriptors. Only materialize objects during their registration phase. */
final class Items {
    static final String FILE = "modlattice/items-v1.json";
    static final Map<String,JsonObject> sources = new TreeMap<>();
    static final Map<ResourceLocation,Block> blocks = new LinkedHashMap<>();
    static final Map<ResourceLocation,EntityType<PathfinderMob>> mobs = new LinkedHashMap<>();
    static final Map<ResourceLocation,EntityType<Effect>> effects = new LinkedHashMap<>();
    static final Map<ResourceLocation,Dust> particles = new LinkedHashMap<>();
    static final Map<String,List<Item>> tabs = new LinkedHashMap<>();
    static final Map<ResourceLocation,JsonObject> models = new HashMap<>();
    static final class Dust extends SimpleParticleType {
        final int life, color;
        Dust(JsonObject spec) { super(false); life = spec.get("life").getAsInt(); color = spec.get("color").getAsInt(); }
    }
    static void load(String modId, Path path) {
        if (!Files.isRegularFile(path)) return;
        try (var reader = Files.newBufferedReader(path)) {
            var manifest = JsonParser.parseReader(reader).getAsJsonObject();
            if (!modId.equals(manifest.get("modId").getAsString()))
                throw new IllegalArgumentException("Unexpected ModLattice owner: " + modId);
            sources.put(modId, manifest);
        } catch (IOException error) { throw new UncheckedIOException(error); }
    }
    static void each(String group, BiConsumer<ResourceLocation,JsonObject> action) {
        sources.forEach((ns,root)->{
            if (!root.has(group)) return;
            for(var entry:root.getAsJsonArray(group)){
                var spec = entry.getAsJsonObject();
                action.accept(ResourceLocation.fromNamespaceAndPath(ns,spec.get("name").getAsString()),spec);
            }
        });
    }
    private static VoxelShape shape(JsonArray boxes) {
        VoxelShape result=Shapes.empty();
        for(var entry:boxes) {
            var b=entry.getAsJsonArray();
            result=Shapes.or(result,Block.box(b.get(0).getAsDouble(),b.get(1).getAsDouble(),b.get(2).getAsDouble(),
                b.get(3).getAsDouble(),b.get(4).getAsDouble(),b.get(5).getAsDouble()));
        }
        return result;
    }
    // Maps use a fixed palette. Resolve the closest entry once per block.
    private static MapColor mapColor(int rgb) {
        MapColor closest=MapColor.NONE;
        int best=Integer.MAX_VALUE;
        for(int i=1;i<64;i++){
            MapColor color=MapColor.byId(i);
            if(color==MapColor.NONE)continue;
            int r=(rgb>>16)-(color.col>>16),g=(rgb>>8&255)-(color.col>>8&255),b=(rgb&255)-(color.col&255);
            int distance=r*r+g*g+b*b;
            if(distance<best){best=distance;closest=color;}
        }
        return closest;
    }
    static void blocks(BiConsumer<ResourceLocation,Block> register) {
        each("blocks",(id,spec)->{
            int glow=spec.get("light").getAsInt();
            var collision=shape(spec.getAsJsonArray("collision"));
            var selection=shape(spec.getAsJsonArray("selection"));
            var settings=BlockBehaviour.Properties.of().setId(ResourceKey.create(Registries.BLOCK,id))
                .strength(spec.get("strength").getAsFloat(),spec.get("resistance").getAsFloat())
                .friction(spec.get("slipperiness").getAsFloat()).lightLevel(state->glow);
            if(spec.has("mapColor"))settings.mapColor(mapColor(spec.get("mapColor").getAsInt()));
            if(collision.isEmpty())settings.noCollission();
            if(!spec.get("occludes").getAsBoolean())settings.noOcclusion();
            Block block=spec.has("storage")?new StorageBlock(settings,collision,selection,spec.getAsJsonObject("storage"),glow):new Block(settings){
                @Override public VoxelShape getCollisionShape(BlockState state,BlockGetter level,BlockPos pos,CollisionContext context){
                    return collision;
                }
                @Override public VoxelShape getShape(BlockState state,BlockGetter level,BlockPos pos,CollisionContext context){
                    return selection;
                }
            };
            blocks.put(id,block);
            register.accept(id,block);
        });
    }
    // No vanilla species AI, sounds, breeding, saddle or lightning conversion.
    // Install only goals declared by the project.
    static final class Actor extends PathfinderMob {
        Actor(EntityType<? extends PathfinderMob> type,Level level,JsonObject spec){
            super(type,level);
            if(spec.has("float"))goalSelector.addGoal(0,new net.minecraft.world.entity.ai.goal.FloatGoal(this));
            if(spec.has("stroll"))goalSelector.addGoal(5,new net.minecraft.world.entity.ai.goal.RandomStrollGoal(this,spec.get("stroll").getAsDouble()));
            if(spec.has("look"))goalSelector.addGoal(6,new net.minecraft.world.entity.ai.goal.LookAtPlayerGoal(this,net.minecraft.world.entity.player.Player.class,spec.get("look").getAsFloat()));
            if(!spec.has("melee"))return;
            var melee=spec.getAsJsonObject("melee");
            goalSelector.addGoal(1,new net.minecraft.world.entity.ai.goal.MeleeAttackGoal(this,melee.get("speed").getAsDouble(),true));
            if(melee.get("retaliate").getAsBoolean())
                targetSelector.addGoal(1,new net.minecraft.world.entity.ai.goal.target.HurtByTargetGoal(this));
            if(melee.get("players").getAsBoolean())
                targetSelector.addGoal(2,new net.minecraft.world.entity.ai.goal.target.NearestAttackableTargetGoal<>(this,net.minecraft.world.entity.player.Player.class,true));
        }
    }
    // Loaders may register items before entity types. The egg must refer to the exact registered instance.
    private static EntityType<PathfinderMob> entityType(ResourceLocation id,JsonObject spec) {
        return mobs.computeIfAbsent(id,key->{
            models.put(key,spec);
            return EntityType.Builder.<PathfinderMob>of((entity,level)->new Actor(entity,level,spec),MobCategory.CREATURE)
                .sized(spec.get("width").getAsFloat(),spec.get("height").getAsFloat())
                .build(ResourceKey.create(Registries.ENTITY_TYPE,key));
        });
    }
    static void entities(BiConsumer<ResourceLocation,EntityType<?>> register) {
        each("entities",(id,spec)->{
            if(!spec.has("effect")){register.accept(id,entityType(id,spec));return;}
            var config=spec.getAsJsonObject("effect");
            var type=EntityType.Builder.<Effect>of((t,l)->new Effect(t,l,config.get("ticks").getAsInt()),MobCategory.MISC)
                .sized(.01f,.01f).noSave().clientTrackingRange(10).updateInterval(1)
                .build(ResourceKey.create(Registries.ENTITY_TYPE,id));
            models.put(id,spec); effects.put(id,type); register.accept(id,type);
        });
    }
    static void attributes(BiConsumer<EntityType<PathfinderMob>,AttributeSupplier.Builder> add) {
        mobs.forEach((id,type)->add.accept(type,Mob.createMobAttributes()
            .add(Attributes.MAX_HEALTH,models.get(id).get("health").getAsDouble())
            .add(Attributes.ATTACK_DAMAGE,models.get(id).has("melee")?models.get(id).getAsJsonObject("melee").get("damage").getAsDouble():0)
            .add(Attributes.MOVEMENT_SPEED,models.get(id).get("speed").getAsDouble())));
    }
    static void particles(BiConsumer<ResourceLocation,Dust> register) {
        each("particles",(id,spec)->{
            var type=new Dust(spec);
            particles.put(id,type);
            register.accept(id,type);
        });
    }
    private static void tab(JsonObject spec,Item item){
        String tab=spec.has("tab")?spec.get("tab").getAsString():"ingredients";
        if(!tab.equals("none"))tabs.computeIfAbsent(tab,k->new ArrayList<>()).add(item);
    }
    static void items(BiConsumer<ResourceLocation,Item> register) {
        each("entities",(id,spec)->{
            if (!spec.has("spawnEgg")) return;
            var key=ResourceLocation.fromNamespaceAndPath(id.getNamespace(),spec.get("spawnEgg").getAsString());
            var egg=new SpawnEggItem(entityType(id,spec),new Item.Properties().setId(ResourceKey.create(Registries.ITEM,key)));
            register.accept(key,egg);
            tabs.computeIfAbsent("spawn_eggs",k->new ArrayList<>()).add(egg);
        });
        each("blocks",(id,spec)->{
            var properties=new Item.Properties().setId(ResourceKey.create(Registries.ITEM,id)).useBlockDescriptionPrefix();
            var item=new BlockItem(blocks.get(id),properties);
            register.accept(id,item);
            tab(spec,item);
        });
        each("items",(id,spec)->{
            var properties=new Item.Properties().setId(ResourceKey.create(Registries.ITEM,id)).stacksTo(spec.get("stack").getAsInt());
            if (spec.has("food")) {
                var food = spec.getAsJsonObject("food");
                var builder = new FoodProperties.Builder().nutrition(food.get("nutrition").getAsInt())
                    .saturationModifier(food.get("saturation").getAsFloat());
                if (food.get("always").getAsBoolean()) builder.alwaysEdible();
                properties.food(builder.build(), Consumables.defaultFood().consumeSeconds(food.get("seconds").getAsFloat()).build());
            }
            Item item=(spec.has("actions")||spec.has("food"))?new Logic(properties,spec):new Item(properties);
            register.accept(id,item);
            tab(spec,item);
        });
    }
    // Compile a bounded, ordered list of post-consumption actions, never arbitrary host code.
    static final class Logic extends Item {
        final List<java.util.function.Consumer<net.minecraft.server.level.ServerPlayer>> actions=new ArrayList<>();
        Logic(Properties properties,JsonObject spec) {
            super(properties);
            if(spec.has("actions"))for(var raw:spec.getAsJsonArray("actions")){
                var action=raw.getAsJsonObject();
                String value=action.get("value").getAsString();
                switch(action.get("op").getAsString()){
                    case "sendMessage" -> {
                        var message=Component.literal(value);
                        actions.add(player->player.sendSystemMessage(message));
                    }
                    case "addExperience" -> {
                        int amount=Integer.parseInt(value);
                        actions.add(player->player.giveExperiencePoints(amount));
                    }
                    case "addTag" -> actions.add(player->player.addTag(value));
                    case "removeTag" -> actions.add(player->player.removeTag(value));
                    default -> throw new IllegalArgumentException("Unknown ModLattice action");
                }
            }
        }
        @Override public ItemStack finishUsingItem(ItemStack stack,Level level,LivingEntity entity){
            ItemStack consumed=stack.copy();
            ItemStack result=super.finishUsingItem(stack,level,entity);
            if(entity instanceof net.minecraft.server.level.ServerPlayer player) Scripts.consume(player,consumed);
            if(entity instanceof net.minecraft.server.level.ServerPlayer player)
                for(var action:actions)action.accept(player);
            return result;
        }
    }
    static void trades(BiConsumer<Integer,VillagerTrades.ItemListing> add) {
        each("trades",(id,spec)->add.accept(spec.get("level").getAsInt(),(merchant,random)->{
            var buy=BuiltInRegistries.ITEM.getValue(ResourceLocation.parse(spec.get("buy").getAsString()));
            var sell=BuiltInRegistries.ITEM.getValue(ResourceLocation.parse(spec.get("sell").getAsString()));
            if(buy==net.minecraft.world.item.Items.AIR||sell==net.minecraft.world.item.Items.AIR)return null;
            return new MerchantOffer(new ItemCost(buy,spec.get("price").getAsInt()),
                new ItemStack(sell,spec.get("count").getAsInt()),spec.get("uses").getAsInt(),1,0.05f);
        }));
    }
}
