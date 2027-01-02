package org.modlattice.items;

import com.google.gson.*;
import java.util.*;
import net.minecraft.core.*;
import net.minecraft.core.particles.SimpleParticleType;
import net.minecraft.core.registries.*;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.*;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.*;
import net.minecraft.sounds.SoundSource;
import net.minecraft.world.effect.*;
import net.minecraft.world.entity.*;
import net.minecraft.world.entity.item.ItemEntity;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.level.levelgen.Heightmap;
import net.minecraft.world.phys.Vec3;
import static org.modlattice.items.ScriptVM.*;

import net.minecraft.network.protocol.game.*;
import net.minecraft.world.level.GameType;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.Property;
import net.minecraft.world.phys.AABB;
import org.modlattice.items.ScriptInventory.Stack;
import static org.modlattice.items.ScriptInventory.*;

class ScriptObjects {
    final MinecraftServer server;
    final ScriptVM vm;
    final ScriptState state;
    final Map<ServerLevel,Dim> dimensions=new IdentityHashMap<>();
    ScriptObjects(MinecraftServer s,String ns,String path){
        server=s;vm=new ScriptVM(ns+"/"+path);state=ScriptState.open(s,ns);
    }
    static Component text(Object value){
        if(!(value instanceof String s))throw new IllegalArgumentException("Expected plain text");
        return Component.literal(s);
    }
    static int integer(Object v,int min,int max){
        double x=num(v);if((int)x!=x||x<min||x>max)throw new IllegalArgumentException("Invalid integer "+x);
        return (int)x;
    }
    static float finite(Object v){
        float x=(float)num(v);if(!Float.isFinite(x))throw new IllegalArgumentException("Invalid number");return x;
    }
    static void check(Obj opt,String... allowed){
        if(opt.isEmpty())return;
        for(String k:opt.keySet())if(!Arrays.asList(allowed).contains(k))throw new IllegalArgumentException("Unsupported option "+k);
    }
    static Obj point(Vec3 v){return point(v.x,v.y,v.z);}
    static Obj point(BlockPos p){return point(p.getX(),p.getY(),p.getZ());}
    static String typeId(Entity e){return BuiltInRegistries.ENTITY_TYPE.getKey(e.getType()).toString();}
    static ResourceLocation dimensionId(Object value){
        ResourceLocation key=id(value);
        return key.toString().equals("minecraft:nether")?ResourceLocation.withDefaultNamespace("the_nether"):key;
    }
    static ResourceLocation id(Object value){return ResourceLocation.parse(str(value instanceof Obj o?o.read("id"):value));}
    static Obj point(double x,double y,double z){return new Obj().field("x",x).field("y",y).field("z",z);}
    static Obj options(Object[] a,int i){return a.length>i&&a[i]!=null?(Obj)a[i]:new Obj();}
    static Vec3 vector(Object o){
        var p=(Obj)o;
        var v=new Vec3(num(p.get("x")),num(p.get("y")),num(p.get("z")));
        if(!(v.lengthSqr()<2e15))throw new IllegalArgumentException("Invalid location");
        return v;
    }

    static Object property(Object value){return value instanceof Integer i?i.doubleValue():value instanceof Boolean?value:value.toString();}
    static <T extends Comparable<T>> BlockState with(BlockState s,Property<T> key,Object v){
        if(key==null)throw new IllegalArgumentException("Unknown block state");
        return s.setValue(key,key.getValue(str(v)).orElseThrow(()->new IllegalArgumentException("Invalid value "+str(v)+" for "+key.getName())));
    }
    static BlockState resolve(Object[] a){
        var s=BuiltInRegistries.BLOCK.getOptional(id(a[0])).orElseThrow().defaultBlockState();
        for(var e:options(a,1).entrySet())s=with(s,s.getBlock().getStateDefinition().getProperty(e.getKey()),e.getValue());
        return s;
    }
    static String blockId(BlockState s){return BuiltInRegistries.BLOCK.getKey(s.getBlock()).toString();}
    static boolean matches(BlockState s,Object[] a){
        if(!id(a[0]).toString().equals(blockId(s)))return false;
        for(var e:options(a,1).entrySet()){
            var k=s.getBlock().getStateDefinition().getProperty(e.getKey());
            if(k==null||!str(property(s.getValue(k))).equals(str(e.getValue())))return false;
        }
        return true;
    }
    static Stack blockStack(BlockState s,Object[] a){return stack(new ItemStack(s.getBlock(),a.length==0?1:integer(a[0],1,64)));}
    static final class Permutation extends Host {
        final BlockState state;
        Permutation(BlockState s){
            state=s;
            field("type",new Host().field("id",blockId(s)))
                .fn("getAllStates",a->{var o=new Obj();s.getValues().forEach((k,v)->o.put(k.getName(),property(v)));return o;})
                .fn("getState",a->{var k=s.getBlock().getStateDefinition().getProperty(str(a[0]));return k==null?null:property(s.getValue(k));})
                .fn("withState",a->new Permutation(with(s,s.getBlock().getStateDefinition().getProperty(str(a[0])),a[1])))
                .fn("matches",a->matches(s,a)).fn("getItemStack",a->blockStack(s,a))
                .fn("getTags",a->s.getTags().map(t->t.location().toString()).toList())
                .fn("hasTag",a->s.getTags().anyMatch(t->t.location().equals(id(a[0]))));
        }
    }
    static boolean valid(ServerLevel l,BlockPos p){return l.isInWorldBounds(p)&&l.hasChunkAt(p);}
    static Object set(ServerLevel l,BlockPos p,BlockState s){
        if(!valid(l,p))throw new IllegalArgumentException("Unloaded block");
        if(!l.setBlockAndUpdate(p,s)&&!l.getBlockState(p).equals(s))throw new IllegalArgumentException("Cannot change block");
        return null;
    }
    Obj block(ServerLevel l,BlockPos p){
        if(!valid(l,p))return null;
        Obj result=new Host(){
            @Override Object read(String k){
                if(k.equals("isValid"))return valid(l,p);
                if(containsKey(k))return super.read(k);
                if(!valid(l,p))throw new IllegalArgumentException("Unloaded block");
                var s=l.getBlockState(p);
                return switch(k){
                    case "#storage"->l.getBlockEntity(p) instanceof StorageBlock.Box box?box.view(l,p):null;
                    case "typeId"->blockId(s);
                    case "type"->new Host().field("id",blockId(s));
                    case "isAir"->s.isAir();case "isLiquid"->s.liquid();
                    case "permutation"->new Permutation(s);
                    case "location"->point(p);
                    default->super.read(k);
                };
            }
        };
        for(var dir:Direction.values()){
            String k=dir==Direction.UP?"above":dir==Direction.DOWN?"below":dir.getName();
            result.fn(k,a->block(l,p.relative(dir,a.length==0?1:integer(a[0],0,512))));
        }
        return result.field("dimension",dimension(l)).field("x",(double)p.getX()).field("y",(double)p.getY()).field("z",(double)p.getZ())
            .fn("offset",a->block(l,p.offset(BlockPos.containing(vector(a[0])))))
            .fn("center",a->point(Vec3.atCenterOf(p))).fn("bottomCenter",a->point(Vec3.atBottomCenterOf(p)))
            .fn("getSkyLightLevel",a->(double)l.getBrightness(net.minecraft.world.level.LightLayer.SKY,p))
            .fn("setWaterlogged",a->{
                var s=l.getBlockState(p);var prop=net.minecraft.world.level.block.state.properties.BlockStateProperties.WATERLOGGED;
                if(!s.hasProperty(prop))throw new IllegalArgumentException("Not waterloggable");
                return set(l,p,s.setValue(prop,truth(a[0])));
            })
            .fn("getLightLevel",a->(double)l.getMaxLocalRawBrightness(p)).fn("getRedstonePower",a->(double)l.getBestNeighborSignal(p))
            .fn("getTags",a->l.getBlockState(p).getTags().map(t->t.location().toString()).toList())
            .fn("hasTag",a->l.getBlockState(p).getTags().anyMatch(t->t.location().equals(id(a[0]))))
            .fn("matches",a->matches(l.getBlockState(p),a)).fn("getItemStack",a->blockStack(l.getBlockState(p),a))
            .fn("setType",a->set(l,p,resolve(a))).fn("setPermutation",a->set(l,p,((Permutation)a[0]).state));
    }
    static String title(String k){return Character.toUpperCase(k.charAt(0))+k.substring(1);}
    static String mode(ServerPlayer p){return title(p.gameMode.getGameModeForPlayer().getName());}
    static String name(Entity e){return e instanceof ServerPlayer p?p.getScoreboardName():e.hasCustomName()?e.getCustomName().getString():"";}
    final class Actor extends ScriptState.Identity {
        final Entity actor;
        Actor(Entity e){super(e);actor=e;}
        @Override boolean isInstance(String type){return type.equals("Entity")||type.equals("Player")&&actor instanceof ServerPlayer;}
        @Override Object read(String k){
            var e=actor;
            return switch(k){
                case "location"->point(e.position());
                case "dimension"->dimension((ServerLevel)e.level());
                case "isValid"->!e.isRemoved();
                case "isOnGround"->e.onGround();case "isInWater"->e.isInWater();
                case "isSneaking"->e.isShiftKeyDown();case "isSprinting"->e.isSprinting();
                case "isSwimming"->e.isSwimming();case "isFalling"->!e.onGround()&&e.getDeltaMovement().y<0;
                case "nameTag"->e.hasCustomName()?e.getCustomName().getString():name(e);
                case "scoreboardIdentity"->new ScriptState.Identity(e);
                case "inputInfo"->new Host().fn("getButtonState",a->{
                    var input=((ServerPlayer)e).getLastClientInput();
                    boolean down=switch(str(a[0])){
                        case "Jump"->input.jump();case "Sneak"->input.shift();
                        default->throw new IllegalArgumentException("Expected Jump or Sneak");
                    };
                    return down?"Pressed":"Released";
                }).fn("getMovementVector",a->{
                    var input=((ServerPlayer)e).getLastClientInput();
                    double x=(input.left()?1:0)-(input.right()?1:0),y=(input.forward()?1:0)-(input.backward()?1:0);
                    double length=Math.max(1,Math.hypot(x,y));
                    return new Obj().field("x",x/length).field("y",y/length);
                });
                case "selectedSlotIndex"->(double)((ServerPlayer)e).getInventory().selected;
                case "level"->(double)((ServerPlayer)e).experienceLevel;
                case "totalXpNeededForNextLevel"->(double)((ServerPlayer)e).getXpNeededForNextLevel();
                case "xpEarnedAtCurrentLevel"->(double)Math.round(((ServerPlayer)e).experienceProgress*((ServerPlayer)e).getXpNeededForNextLevel());
                case "isFlying"->((ServerPlayer)e).getAbilities().flying;
                default->super.read(k);
            };
        }
        @Override void write(String k,Object v){
            mutable();
            switch(k){
                case "selectedSlotIndex"->{
                    var p=(ServerPlayer)actor;int i=integer(v,0,8);
                    p.getInventory().setSelectedHotbarSlot(i);p.connection.send(new ClientboundSetHeldSlotPacket(i));
                }
                case "nameTag"->actor.setCustomName("".equals(v)?null:text(v));
                case "isSneaking"->actor.setShiftKeyDown(truth(v));
                case "isSprinting"->actor.setSprinting(truth(v));
                default->super.write(k,v);
            }
        }
    }
    static Obj effect(MobEffectInstance value){
        if(value==null)return null;
        return new Host().field("typeId",value.getEffect().unwrapKey().orElseThrow().location().toString())
            .field("duration",(double)value.getDuration()).field("amplifier",(double)value.getAmplifier());
    }
    static EquipmentSlot slotName(Object v){return EquipmentSlot.valueOf(str(v).toUpperCase(Locale.ROOT));}
    static final Map<String,String> components=Map.ofEntries(
        Map.entry("Inventory","minecraft:inventory"),
        Map.entry("Health","minecraft:health"),
        Map.entry("Equippable","minecraft:equippable"),
        Map.entry("Hunger","minecraft:player.hunger"),
        Map.entry("Saturation","minecraft:player.saturation"),
        Map.entry("Movement","minecraft:movement"),
        Map.entry("IsBaby","minecraft:is_baby"),
        Map.entry("Item","minecraft:item"),
        Map.entry("Scale","minecraft:scale"),
        Map.entry("IsTamed","minecraft:is_tamed"),
        Map.entry("Tameable","minecraft:tameable"),
        Map.entry("OnFire","minecraft:onfire"),
        Map.entry("Riding","minecraft:riding"),
        Map.entry("Rideable","minecraft:rideable"),
        Map.entry("Projectile","minecraft:projectile"),
        Map.entry("FireImmune","minecraft:fire_immune"),
        Map.entry("IsSheared","minecraft:is_sheared"),
        Map.entry("IsCharged","minecraft:is_charged"),
        Map.entry("IsIgnited","minecraft:is_ignited"),
        Map.entry("Breathable","minecraft:breathable"),
        Map.entry("Color","minecraft:color"),
        Map.entry("TypeFamily","minecraft:type_family"));
    static Obj componentTypes(){
        var obj=new Host();components.forEach(obj::put);return obj;
    }
    static List<String> families(Entity e){
        var list=new ArrayList<String>();
        list.add(BuiltInRegistries.ENTITY_TYPE.getKey(e.getType()).getPath());
        if(e instanceof Mob)list.add("mob");
        if(e instanceof net.minecraft.world.entity.animal.Animal)list.add("animal");
        if(e instanceof net.minecraft.world.entity.monster.Enemy)list.add("monster");
        if(e instanceof net.minecraft.world.entity.projectile.Projectile)list.add("projectile");
        if(e.getType().is(net.minecraft.tags.EntityTypeTags.UNDEAD))list.add("undead");
        return list;
    }
    static Obj attribute(java.util.function.DoubleSupplier get,java.util.function.DoubleConsumer set,double normal,double max){
        return new Host(){
            @Override Object read(String k){return k.equals("currentValue")?get.getAsDouble():super.read(k);}
        }.field("effectiveMax",max).field("effectiveMin",0d).field("defaultValue",normal)
            .fn("setCurrentValue",a->{double v=finite(a[0]);set.accept(Math.clamp(v,0,max));return true;})
            .fn("resetToDefaultValue",a->{set.accept(normal);return null;})
            .fn("resetToMaxValue",a->{set.accept(max);return null;})
            .fn("resetToMinValue",a->{set.accept(0);return null;});
    }
    final Map<Entity,Double> initialSpeed=new WeakHashMap<>();
    Obj component(Entity e,Object value){
        var key=id(value).toString();
        Obj part=switch(key){
            case "minecraft:player.hunger"->e instanceof ServerPlayer p?attribute(()->p.getFoodData().getFoodLevel(),
                n->p.getFoodData().setFoodLevel((int)n),20,20):null;
            case "minecraft:player.saturation"->e instanceof ServerPlayer p?attribute(()->p.getFoodData().getSaturationLevel(),
                n->p.getFoodData().setSaturation((float)n),5,20):null;
            case "minecraft:movement"->{
                if(!(e instanceof LivingEntity mob))yield null;
                var speed=mob.getAttribute(net.minecraft.world.entity.ai.attributes.Attributes.MOVEMENT_SPEED);
                yield speed==null?null:attribute(speed::getBaseValue,speed::setBaseValue,
                    initialSpeed.computeIfAbsent(mob,k->speed.getBaseValue()),1024);
            }
            case "minecraft:scale"->e instanceof LivingEntity mob?new Host().field("value",(double)mob.getScale()):null;
            case "minecraft:is_baby"->e instanceof LivingEntity mob&&mob.isBaby()?new Host():null;
            case "minecraft:fire_immune"->e.fireImmune()?new Host():null;
            case "minecraft:is_charged"->e instanceof net.minecraft.world.entity.monster.Creeper mob&&mob.isPowered()?new Host():null;
            case "minecraft:is_ignited"->e instanceof net.minecraft.world.entity.monster.Creeper mob&&mob.isIgnited()?new Host():null;
            case "minecraft:is_sheared"->e instanceof net.minecraft.world.entity.animal.Sheep sheep&&sheep.isSheared()?new Host():null;
            case "minecraft:color"->e instanceof net.minecraft.world.entity.animal.Sheep sheep?new Host().field("value",(double)sheep.getColor().getId()):null;
            case "minecraft:breathable"->e instanceof LivingEntity mob?new Host().field("breathesWater",mob.canBreatheUnderwater())
                .field("breathesAir",!(e instanceof net.minecraft.world.entity.animal.WaterAnimal)).field("totalSupply",e.getMaxAirSupply()/20d):null;
            case "minecraft:onfire"->e.isOnFire()?new Host(){
                @Override Object read(String k){return k.equals("onFireTicksRemaining")?(double)Math.max(0,e.getRemainingFireTicks()):super.read(k);}
            }:null;
            case "minecraft:item"->e instanceof ItemEntity drop?new Host(){
                @Override Object read(String k){return k.equals("itemStack")?stack(drop.getItem()):super.read(k);}
            }:null;
            case "minecraft:riding"->e.isPassenger()?new Host().field("entityRidingOn",entity(e.getVehicle())):null;
            case "minecraft:rideable"->{
                boolean boat=e instanceof net.minecraft.world.entity.vehicle.AbstractBoat;
                if(!boat&&!(e instanceof net.minecraft.world.entity.vehicle.AbstractMinecart||e instanceof net.minecraft.world.entity.animal.horse.AbstractHorse||
                    e instanceof net.minecraft.world.entity.animal.Pig||e instanceof net.minecraft.world.entity.monster.Strider))yield null;
                yield new Host().field("seatCount",boat?2d:1d).fn("getRiders",a->e.getPassengers().stream().map(this::entity).toList())
                    .fn("addRider",a->((Actor)a[0]).actor.startRiding(e))
                    .fn("ejectRider",a->{var rider=((Actor)a[0]).actor;if(rider.getVehicle()==e)rider.stopRiding();return null;})
                    .fn("ejectRiders",a->{e.ejectPassengers();return null;});
            }
            case "minecraft:projectile"->e instanceof net.minecraft.world.entity.projectile.Projectile projectile?
                new Host().field("owner",entity(projectile.getOwner())).fn("shoot",a->{
                    var v=vector(a[0]);projectile.shoot(v.x,v.y,v.z,(float)v.length(),0);projectile.hurtMarked=true;return null;
                }):null;
            case "minecraft:type_family"->new Host().fn("getTypeFamilies",a->families(e)).fn("hasTypeFamily",a->families(e).contains(str(a[0])));
            case "minecraft:tameable","minecraft:is_tamed"->{
                if(!(e instanceof TamableAnimal pet)||key.endsWith(":is_tamed")&&!pet.isTame())yield null;
                yield new Host(){
                    @Override Object read(String k){
                        var owner=pet.getOwnerUUID();
                        return switch(k){
                            case "tamedToPlayer"->owner==null?null:entity(server.getPlayerList().getPlayer(owner));
                            case "tamedToPlayerId"->owner==null?null:owner.toString();
                            case "isTamed"->pet.isTame();
                            default->super.read(k);
                        };
                    }
                }.fn("tame",a->{if(pet.isTame())return false;pet.tame((ServerPlayer)((Actor)a[0]).actor);return pet.isTame();});
            }
            default->basic(e,key);
        };
        if(part==null)return null;
        return new Host(){
            @Override Object read(String k){
                return switch(k){
                    case "entity"->entity(e);
                    case "typeId"->key;
                    case "isValid"->!e.isRemoved();
                    default->part.read(k);
                };
            }
        };
    }
    static Obj basic(Entity e,Object value){
        if(!(e instanceof LivingEntity mob))return null;
        return switch(id(value).toString()){
            case "minecraft:inventory"->e instanceof ServerPlayer p?new Host().field("inventorySize",36d).field("container",new ScriptInventory(p)):null;
            case "minecraft:health"->new Host(){
                @Override Object read(String k){
                    return switch(k){
                        case "currentValue"->(double)mob.getHealth();case "effectiveMax"->(double)mob.getMaxHealth();
                        case "defaultValue"->mob.getAttributeBaseValue(net.minecraft.world.entity.ai.attributes.Attributes.MAX_HEALTH);
                        default->super.read(k);
                    };
                }
            }.field("effectiveMin",0d).fn("setCurrentValue",a->{mob.setHealth(finite(a[0]));return true;})
                .fn("resetToMaxValue",a->{mob.setHealth(mob.getMaxHealth());return null;})
                .fn("resetToMinValue",a->{mob.setHealth(0);return null;})
                .fn("resetToDefaultValue",a->{mob.setHealth((float)mob.getAttributeBaseValue(net.minecraft.world.entity.ai.attributes.Attributes.MAX_HEALTH));return null;});
            case "minecraft:equippable"->new Host().fn("getEquipment",a->stack(mob.getItemBySlot(slotName(a[0]))))
                .fn("setEquipment",a->{mob.setItemSlot(slotName(a[0]),unwrap(a,1));return true;});
            default->throw new IllegalArgumentException("Unsupported component "+str(value));
        };
    }
    static boolean teleport(Entity e,Object[] a){
        Vec3 v=vector(a[0]);var o=options(a,1);check(o,"dimension","rotation","facingLocation","keepVelocity","checkForBlocks");
        var l=o.containsKey("dimension")?((Dim)o.get("dimension")).level:(ServerLevel)e.level();
        if(!l.isInWorldBounds(BlockPos.containing(v)))return false;
        if(truth(o.get("checkForBlocks"))&&!l.noCollision(e,e.getBoundingBox().move(v.subtract(e.position()))))return false;
        float pitch=e.getXRot(),yaw=e.getYRot();
        if(o.get("rotation") instanceof Obj r){pitch=finite(r.get("x"));yaw=finite(r.get("y"));}
        if(o.containsKey("facingLocation")){
            if(o.containsKey("rotation"))throw new IllegalArgumentException("Conflicting rotation");
            var delta=vector(o.get("facingLocation")).subtract(v);
            pitch=(float)-Math.toDegrees(Math.atan2(delta.y,delta.horizontalDistance()));
            yaw=(float)Math.toDegrees(Math.atan2(-delta.x,delta.z));
        }
        var speed=e.getDeltaMovement();
        boolean ok=e.teleportTo(l,v.x,v.y,v.z,Set.of(),yaw,pitch,true);
        if(ok){e.setDeltaMovement(truth(o.get("keepVelocity"))?speed:Vec3.ZERO);e.hurtMarked=true;}
        return ok;
    }
    static boolean damage(Entity e,Object[] a){
        var opt=options(a,1);check(opt,"cause","damagingEntity");var sources=e.damageSources();
        Entity owner=opt.get("damagingEntity") instanceof Actor src?src.actor:null;
        var source=switch(str(opt.get("cause"))){
            case "entityExplosion"->sources.explosion(owner,owner);
            case "blockExplosion"->sources.explosion((Entity)null,null);
            case "entityAttack"->owner instanceof ServerPlayer p?sources.playerAttack(p):owner instanceof LivingEntity mob?sources.mobAttack(mob):sources.generic();
            case "magic"->sources.magic();case "fall"->sources.fall();case "fire"->sources.inFire();
            case "fireTick"->sources.onFire();case "lava"->sources.lava();case "drowning"->sources.drown();
            case "lightning"->sources.lightningBolt();case "void"->sources.fellOutOfWorld();case "freezing"->sources.freeze();
            case "projectile"->sources.thrown(Objects.requireNonNull(owner),owner);
            case "undefined"->sources.generic();default->throw new IllegalArgumentException("Unknown damage cause");
        };
        double amount=num(a[0]);if(!(amount>=0&&amount<=1000000))throw new IllegalArgumentException("damage");
        boolean applied=e.hurtServer((ServerLevel)e.level(),source,(float)amount);
        if(Effect.DEBUG)System.out.println("[MLHIT] "+e.getStringUUID()+" "+amount+" "+applied+" "+
            (e instanceof LivingEntity living?living.getHealth():-1));
        return applied;
    }
    // A weak pair preserves JS identity while a script holds a wrapper without
    // pinning an unloaded actor. Respawn creates a new Java entity instance.
    final Map<Entity,java.lang.ref.WeakReference<Obj>> actors=new WeakHashMap<>();
    Obj entity(Entity e){
        if(e==null)return null;
        var ref=actors.get(e);var cached=ref==null?null:ref.get();if(cached!=null)return cached;
        Obj out=new Actor(e).field("typeId",typeId(e)).field("id",e.getStringUUID())
            .fn("playAnimation",a->{
                if(!(e instanceof net.minecraft.server.level.ServerPlayer player)||ScriptForms.send==null)
                    throw new IllegalArgumentException("playAnimation requires a player");
                String clip=str(a[0]);
                boolean found=Items.sources.values().stream().anyMatch(m->m.has("poses")&&m.getAsJsonObject("poses").has(clip));
                if(!found)throw new IllegalArgumentException("Missing player animation "+clip);
                var wire=new ScriptForms.Wire("pose",player.getStringUUID()+" "+clip+" "+player.level().getGameTime());
                for(var viewer:player.serverLevel().players())if(viewer==player||viewer.distanceToSqr(player)<160*160)
                    ScriptForms.send.accept(viewer,wire);
                return null;
            })
            .fn("addTag",a->e.addTag(str(a[0]))).fn("removeTag",a->e.removeTag(str(a[0]))).fn("hasTag",a->e.getTags().contains(str(a[0])))
            .fn("getTags",a->new ArrayList<>(e.getTags())).fn("matches",a->filter(e,options(a,0)))
            .fn("remove",a->{if(e instanceof ServerPlayer)throw new IllegalArgumentException("player");e.discard();return null;})
            .fn("kill",a->{e.kill((ServerLevel)e.level());return !e.isAlive();})
            .fn("getHeadLocation",a->point(e.getEyePosition())).fn("getViewDirection",a->point(e.getLookAngle()))
            .fn("getAABB",a->{var box=e.getBoundingBox();return new Obj().field("center",point(box.getCenter()))
                .field("extent",point(box.getXsize()/2,box.getYsize()/2,box.getZsize()/2));})
            .fn("lookAt",a->{e.lookAt(net.minecraft.commands.arguments.EntityAnchorArgument.Anchor.EYES,vector(a[0]));return null;})
            .fn("getBlockStandingOn",a->e.onGround()?block((ServerLevel)e.level(),e.getOnPos()):null)
            .fn("applyKnockback",a->{var h=(Obj)a[0];double x=finite(h.get("x")),z=finite(h.get("z")),y=finite(a[1]);
                e.setDeltaMovement(e.getDeltaMovement().add(x,y,z));e.hurtMarked=true;return null;})
            .fn("getVelocity",a->point(e.getDeltaMovement()))
            .fn("clearVelocity",a->{e.setDeltaMovement(Vec3.ZERO);e.hurtMarked=true;return null;})
            .fn("applyImpulse",a->{e.setDeltaMovement(e.getDeltaMovement().add(vector(a[0])));e.hurtMarked=true;return null;})
            .fn("getRotation",a->new Obj().field("x",(double)e.getXRot()).field("y",(double)e.getYRot()))
            .fn("setRotation",a->{var r=(Obj)a[0];float pitch=finite(r.get("x")),yaw=finite(r.get("y"));
                if(e instanceof ServerPlayer p)p.connection.teleport(e.getX(),e.getY(),e.getZ(),yaw,pitch);
                else {e.setXRot(pitch);e.setYRot(yaw);}return null;})
            .fn("setOnFire",a->{e.igniteForSeconds(finite(a[0]));return e.isOnFire();})
            .fn("extinguishFire",a->{boolean was=e.isOnFire();e.extinguishFire();return was;})
            .fn("getComponents",a->components.values().stream().sorted().map(k->component(e,k)).filter(Objects::nonNull).toList())
            .fn("getComponent",a->component(e,a[0])).fn("hasComponent",a->component(e,a[0])!=null)
            .fn("teleport",a->{if(!teleport(e,a))throw new IllegalArgumentException("Teleport failed");return null;})
            .fn("tryTeleport",a->teleport(e,a)).fn("applyDamage",a->damage(e,a))
            .fn("getEffects",a->e instanceof LivingEntity mob?mob.getActiveEffects().stream().map(ScriptObjects::effect).toList():List.of())
            .fn("getEffect",a->e instanceof LivingEntity mob?effect(mob.getEffect(BuiltInRegistries.MOB_EFFECT.get(id(a[0])).orElseThrow())):null)
            .fn("removeEffect",a->e instanceof LivingEntity mob&&mob.removeEffect(BuiltInRegistries.MOB_EFFECT.get(id(a[0])).orElseThrow()))
            .fn("addEffect",a->{
                var o=options(a,2);check(o,"amplifier","showParticles");
                var type=BuiltInRegistries.MOB_EFFECT.get(id(a[0])).orElseThrow();
                var mob=(LivingEntity)e;
                mob.addEffect(new MobEffectInstance(type,integer(a[1],1,20000000),integer(o.getOrDefault("amplifier",0),0,255),false,truth(o.getOrDefault("showParticles",true))));
                return effect(mob.getEffect(type));
            });
        actors.put(e,new java.lang.ref.WeakReference<>(out));
        state.bind(out,e.getStringUUID());
        if(e instanceof ServerPlayer p){
            out.field("name",name(p)).fn("sendMessage",a->{p.sendSystemMessage(text(a[0]));return null;})
                .fn("addExperience",a->{p.giveExperiencePoints(integer(a[0],-1000000,1000000));return (double)p.totalExperience;})
                .fn("addLevels",a->{p.giveExperienceLevels(integer(a[0],-24791,24791));return (double)p.experienceLevel;})
                .fn("getTotalXp",a->(double)p.totalExperience)
                .fn("resetLevel",a->{p.setExperienceLevels(0);p.setExperiencePoints(0);p.totalExperience=0;return null;})
                .fn("getGameMode",a->mode(p)).fn("setGameMode",a->{String k=str(a[0]).toLowerCase(Locale.ROOT);
                    var mode=GameType.byName(k);if(!mode.getName().equals(k))throw new IllegalArgumentException("Unknown game mode");
                    p.setGameMode(mode);return null;})
                .fn("spawnParticle",a->{
                    var v=vector(a[1]);String key=str(a[0]);
                    if(!(BuiltInRegistries.PARTICLE_TYPE.getValue(id(particles.getOrDefault(key,key))) instanceof SimpleParticleType type))
                        throw new IllegalArgumentException("Unsupported particle "+key);
                    p.serverLevel().sendParticles(p,type,false,false,v.x,v.y,v.z,1,0,0,0,0);return null;
                })
                .fn("playSound",a->sound(p.serverLevel(),p,a))
                .field("onScreenDisplay",new Host().fn("setActionBar",a->{p.displayClientMessage(text(a[0]),true);return null;})
                    .fn("updateSubtitle",a->{p.connection.send(new ClientboundSetSubtitleTextPacket(text(a[0])));return null;})
                    .fn("setTitle",a->{
                        var o=options(a,1);check(o,"subtitle","fadeInDuration","fadeOutDuration","stayDuration");
                        p.connection.send(new ClientboundSetTitlesAnimationPacket(integer(o.getOrDefault("fadeInDuration",10),0,100000),
                            integer(o.getOrDefault("stayDuration",70),0,100000),integer(o.getOrDefault("fadeOutDuration",20),0,100000)));
                        if(o.containsKey("subtitle"))p.connection.send(new ClientboundSetSubtitleTextPacket(text(o.get("subtitle"))));
                        p.connection.send(new ClientboundSetTitleTextPacket(text(a[0])));return null;
                    }));
        }
        return out;
    }
    static List<?> array(Obj o,String k){return (List<?>)o.getOrDefault(k,List.of());}
    static boolean filter(Entity e,Obj o){
        if(o.isEmpty())return true;
        if(o.containsKey("type")&&!typeId(e).equals(id(o.get("type")).toString()))return false;
        for(Object x:array(o,"excludeTypes"))if(typeId(e).equals(id(x).toString()))return false;
        if(o.containsKey("name")&&!name(e).equals(o.get("name"))||array(o,"excludeNames").contains(name(e)))return false;
        if(o.containsKey("families")||o.containsKey("excludeFamilies")){
            var family=families(e);
            if(!family.containsAll(array(o,"families"))||!Collections.disjoint(family,array(o,"excludeFamilies")))return false;
        }
        if(!e.getTags().containsAll(array(o,"tags"))||!Collections.disjoint(e.getTags(),array(o,"excludeTags")))return false;
        if(o.containsKey("gameMode")||o.containsKey("excludeGameModes")||o.containsKey("maxLevel")||o.containsKey("minLevel")){
            if(!(e instanceof ServerPlayer p)||o.containsKey("gameMode")&&!mode(p).equals(o.get("gameMode"))||array(o,"excludeGameModes").contains(mode(p)))return false;
            if(p.experienceLevel<num(o.getOrDefault("minLevel",0))||p.experienceLevel>num(o.getOrDefault("maxLevel",Integer.MAX_VALUE)))return false;
        }
        return true;
    }
    List<Obj> query(ServerLevel level,Obj o,boolean players){
        check(o,"type","name","families","excludeFamilies","excludeNames","excludeTypes","tags","excludeTags","gameMode","excludeGameModes","minLevel","maxLevel",
            "location","minDistance","maxDistance","volume","closest","farthest");
        boolean reverse=o.containsKey("farthest"),sort=reverse||o.containsKey("closest");
        if(reverse&&o.containsKey("closest"))throw new IllegalArgumentException("Conflicting sort");
        Vec3 c=o.containsKey("location")?vector(o.get("location")):Vec3.ZERO;
        double min=num(o.getOrDefault("minDistance",0)),max=num(o.getOrDefault("maxDistance",Double.POSITIVE_INFINITY));
        if(!(min>=0&&max>=min))throw new IllegalArgumentException("Invalid radius");
        AABB box=o.containsKey("volume")?new AABB(c,c.add(vector(o.get("volume")))):null;
        int count=sort?integer(o.get(reverse?"farthest":"closest"),1,16384):16384;
        Iterable<? extends Entity> candidates;
        if(players)candidates=level==null?server.getPlayerList().getPlayers():level.players();
        else if(max<=128)candidates=level.getEntities((Entity)null,new AABB(c,c).inflate(max+1),e->true);
        else candidates=level.getAllEntities();
        var found=new ArrayList<Entity>();
        for(Entity e:candidates){
            charge(4);
            if(e.isRemoved())continue;
            double d=e.position().distanceToSqr(c);
            if(d>max*max||d<min*min||box!=null&&!box.intersects(e.getBoundingBox())||!filter(e,o))continue;
            if(found.size()>=16384)throw limit();
            found.add(e);
        }
        if(sort)found.sort(Comparator.comparingDouble(e->(reverse?-1:1)*e.position().distanceToSqr(c)));
        var result=new ArrayList<Obj>();
        for(var e:found){
            if(result.size()>=count)break;
            charge(120);
            result.add(entity(e));
        }
        return result;
    }
    static final Map<String,String> sounds=Map.of("dig.grass","block.grass.break","random.orb","entity.experience_orb.pickup",
        "random.bow","entity.arrow.shoot","random.explode","entity.generic.explode");
    static final Map<String,String> particles=Map.of("minecraft:villager_happy","minecraft:happy_villager",
        "minecraft:snowflake_particle","minecraft:snowflake","minecraft:basic_crit_particle","minecraft:crit",
        "minecraft:huge_explosion_emitter","minecraft:explosion_emitter");
    static Object sound(ServerLevel l,ServerPlayer p,Object[] a){
        var opt=options(a,p==null?2:1);
        if(p==null)check(opt,"pitch","volume");else check(opt,"pitch","volume","location");
        String name=str(a[0]);
        var sound=BuiltInRegistries.SOUND_EVENT.getOptional(id(sounds.getOrDefault(name,name))).orElseThrow();
        float volume=finite(opt.getOrDefault("volume",1)),pitch=finite(opt.getOrDefault("pitch",1));
        if(p==null){var v=vector(a[1]);l.playSound(null,v.x,v.y,v.z,sound,SoundSource.NEUTRAL,volume,pitch);}
        else if(opt.containsKey("location")){
            var v=vector(opt.get("location"));
            p.connection.send(new ClientboundSoundPacket(BuiltInRegistries.SOUND_EVENT.wrapAsHolder(sound),SoundSource.PLAYERS,v.x,v.y,v.z,volume,pitch,l.random.nextLong()));
        }else p.playNotifySound(sound,SoundSource.PLAYERS,volume,pitch);
        return null;
    }
    static final class Dim extends Host {
        final ServerLevel level;
        Dim(ServerLevel level){this.level=level;}
    }
    Obj dimension(ServerLevel l){return dimensions.computeIfAbsent(l,this::createDimension);}
    Obj search(ServerLevel level,Object[] a,Direction dir){
        var start=BlockPos.containing(vector(a[0]));var o=options(a,1);check(o,"maxDistance","includeLiquidBlocks","includePassableBlocks");
        int n=integer(o.getOrDefault("maxDistance",level.getHeight()),1,1024);
        for(int i=1;i<=n;i++){
            charge(5);
            var p=start.relative(dir,i);
            if(!valid(level,p))return null;
            var s=level.getBlockState(p);
            if(s.isAir())continue;
            if(s.liquid()?truth(o.get("includeLiquidBlocks")):truth(o.get("includePassableBlocks"))||!s.getCollisionShape(level,p).isEmpty())return block(level,p);
        }
        return null;
    }
    Dim createDimension(ServerLevel level){
        var dim=new Dim(level);
        dim.field("heightRange",new Obj().field("min",(double)level.getMinY()).field("max",level.getMaxY()+1d))
            .fn("getBlockAbove",a->search(level,a,Direction.UP)).fn("getBlockBelow",a->search(level,a,Direction.DOWN))
            .fn("getSkyLightLevel",a->(double)level.getBrightness(net.minecraft.world.level.LightLayer.SKY,BlockPos.containing(vector(a[0]))))
            .fn("getBiome",a->new Host().field("id",level.getBiome(BlockPos.containing(vector(a[0]))).unwrapKey().orElseThrow().location().toString()))
            .fn("setWeather",a->{
                if(level!=server.overworld())throw new IllegalArgumentException("Overworld weather only");
                int duration=a.length>1?integer(a[1],1,10000000):6000;
                switch(str(a[0])){
                    case "Clear"->level.setWeatherParameters(duration,0,false,false);
                    case "Rain"->level.setWeatherParameters(0,duration,true,false);
                    case "Thunder"->level.setWeatherParameters(0,duration,true,true);
                    default->throw new IllegalArgumentException("Unexpected weather");
                }
                return null;
            })
            .fn("isChunkLoaded",a->level.hasChunkAt(BlockPos.containing(vector(a[0]))))
            .fn("getLightLevel",a->(double)level.getMaxLocalRawBrightness(BlockPos.containing(vector(a[0]))))
            .fn("setBlockType",a->set(level,BlockPos.containing(vector(a[0])),resolve(new Object[]{a[1]})))
            .fn("setBlockPermutation",a->set(level,BlockPos.containing(vector(a[0])),((Permutation)a[1]).state))
            .fn("getEntitiesAtBlockLocation",a->level.getEntities((Entity)null,new AABB(BlockPos.containing(vector(a[0]))),e->true).stream()
                .map(e->{charge(120);return entity(e);}).toList())
            .fn("spawnXp",a->{ExperienceOrb.award(level,vector(a[0]),integer(a[1],1,100000));return null;})
            .field("id",level.dimension().location().toString().equals("minecraft:the_nether")?"minecraft:nether":level.dimension().location().toString())
            .fn("getEntities",a->query(level,options(a,0),false)).fn("getPlayers",a->query(level,options(a,0),true))
            .fn("getBlock",a->block(level,BlockPos.containing(vector(a[0]))))
            .fn("getTopmostBlock",a->{
                var p=(Obj)a[0];int x=(int)Math.floor(num(p.get("x"))),z=(int)Math.floor(num(p.get("z")));
                if(!level.hasChunkAt(new BlockPos(x,0,z)))return null;
                int y=level.getHeight(Heightmap.Types.WORLD_SURFACE,x,z)-1;
                if(a.length>1){
                    y=Math.min(y,integer(a[1],level.getMinY(),level.getMaxY()));
                    while(y>=level.getMinY()&&level.getBlockState(new BlockPos(x,y,z)).isAir()){charge(5);y--;}
                }
                return block(level,new BlockPos(x,y,z));
            }).fn("spawnEntity",a->{
                Vec3 v=vector(a[1]);
                Entity e=Objects.requireNonNull(BuiltInRegistries.ENTITY_TYPE.getOptional(id(a[0])).orElseThrow().create(level,EntitySpawnReason.EVENT));
                e.moveTo(v.x,v.y,v.z,0,0);
                if(!level.addFreshEntity(e))throw new IllegalArgumentException("spawn failed");
                return entity(e);
            }).fn("spawnItem",a->{
                var v=vector(a[1]);var drop=new ItemEntity(level,v.x,v.y,v.z,((Stack)a[0]).copy());
                drop.setDefaultPickUpDelay();level.addFreshEntity(drop);return entity(drop);
            }).fn("spawnParticle",a->{
                var v=vector(a[1]);String name=str(a[0]);
                if(BuiltInRegistries.PARTICLE_TYPE.getValue(id(particles.getOrDefault(name,name))) instanceof SimpleParticleType p)
                    level.sendParticles(p,v.x,v.y,v.z,1,0,0,0,0);
                else throw new IllegalArgumentException("Unsupported particle "+name);
                return null;
            }).fn("playSound",a->sound(level,null,a));
        return dim;
    }
}
