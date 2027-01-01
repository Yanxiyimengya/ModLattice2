package org.modlattice.items;

import java.util.*;
import net.minecraft.core.*;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.*;
import net.minecraft.world.effect.MobEffectInstance;
import net.minecraft.world.entity.*;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.level.block.*;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.BlockStateProperties;
import static org.modlattice.items.ScriptInventory.stack;
import static org.modlattice.items.ScriptObjects.*;
import static org.modlattice.items.Scripts.*;

// Observe only families with listeners. Snapshot before dispatch so callbacks
// can remove entities, add effects, swap slots or change dimensions safely.
final class ScriptEvents {
    private static final Map<LivingEntity,Sample> samples=new WeakHashMap<>();
    private static final Map<ServerPlayer,Equipment> equipment=new WeakHashMap<>();
    private static String weather;
    private static final List<LivingEntity> living=new ArrayList<>();
    static void clear(){samples.clear();equipment.clear();weather=null;}
    static void poll(MinecraftServer server){
        if(listening("weatherChange")){
            var level=server.overworld();
            String previous=weather;
            weather=level.isThundering()?"Thunder":level.isRaining()?"Rain":"Clear";
            if(previous!=null&&!previous.equals(weather))emit("weatherChange",m->new Event(false).field("dimension","minecraft:overworld")
                .field("previousWeather",previous).field("newWeather",weather));
        }else weather=null;
        boolean inventory=listening("playerInventoryItemChange"),use=listening("itemStartUse","itemStopUse","itemReleaseUse");
        boolean swing=listening("playerSwingStart");
        if(inventory||use||swing){
            for(var p:List.copyOf(server.getPlayerList().getPlayers()))
                equipment.computeIfAbsent(p,k->new Equipment()).update(p,inventory,use,swing);
        }else if(!equipment.isEmpty())equipment.clear();
        boolean health=listening("entityHealthChanged","entityHeal"),pose=listening("entityStartSneaking","entityStopSneaking");
        boolean effects=listening("effectAdd"),tame=listening("entityTamed");
        if(!health&&!pose&&!effects&&!tame){if(!samples.isEmpty())samples.clear();return;}
        for(var level:server.getAllLevels()){
            try{
                for(var e:level.getAllEntities())
                    if(e instanceof LivingEntity mob&&(health||pose||effects||mob instanceof TamableAnimal))living.add(mob);
                for(var e:living)if(!e.isRemoved())samples.computeIfAbsent(e,k->new Sample()).update(e,health,pose,effects,tame);
            }finally{living.clear();}
        }
    }
    static final class Equipment {
        ItemStack[] slots;
        ItemStack hand=ItemStack.EMPTY;
        int elapsed;
        boolean swinging,initialized;
        void update(ServerPlayer p,boolean inventory,boolean use,boolean swing){
            if(inventory){
                boolean first=slots==null;
                if(first)slots=new ItemStack[36];
                for(int i=0;i<36;i++){
                    var current=p.getInventory().getItem(i);
                    if(!first&&ItemStack.matches(current,slots[i]))continue;
                    int index=i;
                    var previous=slots[i];
                    var next=slots[i]=current.copy();
                    if(!first)emit("playerInventoryItemChange",m->new Event(false).field("player",m.entity(p))
                        .field("inventoryType",index<9?"Hotbar":"Inventory").field("slot",(double)index)
                        .field("beforeItemStack",stack(previous)).field("itemStack",stack(next)));
                }
            }else slots=null;
            if(use){
                var next=p.getUseItem();
                if(!ItemStack.isSameItemSameComponents(hand,next)){
                    var old=hand;
                    if(!old.isEmpty()){
                        used("itemStopUse",p,old,elapsed);
                        if(old.useOnRelease())used("itemReleaseUse",p,old,elapsed);
                    }
                    hand=next.copy();
                    if(!next.isEmpty())used("itemStartUse",p,hand,next.getUseDuration(p));
                }
                elapsed=p.getTicksUsingItem();
            }
            if(swing&&initialized&&!swinging&&p.swinging)
                emit("playerSwingStart",m->new Event(false).field("player",m.entity(p)).field("heldItemStack",stack(p.getMainHandItem()))
                    .field("swingSource",p.isUsingItem()?"UseItem":"None"));
            swinging=p.swinging;initialized=true;
        }
        static void used(String key,ServerPlayer p,ItemStack item,int ticks){
            emit(key,m->new Event(false).field("source",m.entity(p)).field("itemStack",stack(item)).field("useDuration",(double)ticks));
        }
    }
    static final class Sample {
        boolean initialized,sneaking,tamed;
        float hp;
        Map<Object,Long> active;
        void update(LivingEntity e,boolean health,boolean pose,boolean effects,boolean tame){
            float next=e.getHealth(),old=hp;
            if(health&&initialized&&next!=old){
                emit("entityHealthChanged",m->new Event(false).field("entity",m.entity(e)).field("oldValue",(double)old).field("newValue",(double)next));
                if(next>old)emit("entityHeal",m->new Event(false).field("healedEntity",m.entity(e)).field("healing",(double)(next-old))
                    .field("healSource",new Event(false).field("cause","Heal")));
            }
            hp=next;
            boolean shift=e.isShiftKeyDown();
            if(pose&&initialized&&shift!=sneaking)
                emit(shift?"entityStartSneaking":"entityStopSneaking",m->new Event(false).field("entity",m.entity(e)));
            sneaking=shift;
            if(tame&&e instanceof TamableAnimal pet){
                boolean now=pet.isTame();
                if(initialized&&now&&!tamed&&pet.getOwner()!=null)
                    emit("entityTamed",m->new Event(false).field("entity",m.entity(e)).field("tamingEntity",m.entity(pet.getOwner())));
                tamed=now;
            }
            if(!effects)active=null;
            if(effects&&(!e.getActiveEffects().isEmpty()||active!=null)){
                if(active==null)active=new HashMap<>();
                active.keySet().retainAll(e.getActiveEffectsMap().keySet());
                for(MobEffectInstance effect:List.copyOf(e.getActiveEffects())){
                    long now=((long)effect.getAmplifier()<<32)|Integer.toUnsignedLong(effect.getDuration());
                    Long prev=active.put(effect.getEffect(),now);
                    if(initialized&&(prev==null||(prev>>32)!=(now>>32)||now>prev))
                        emit("effectAdd",m->new Event(false).field("entity",m.entity(e)).field("effect",effect(effect)));
                }
                if(active.isEmpty())active=null;
            }
            initialized=true;
        }
    }
    static void strike(ServerPlayer p,BlockPos pos,Direction face){
        if(p.isSpectator()||face==null||!listening("entityHitBlock","playerStartBreakingBlock"))return;
        var level=p.serverLevel();var state=level.getBlockState(pos);
        String dir=title(face.getName());
        emit("entityHitBlock",m->new Event(false).field("damagingEntity",m.entity(p)).field("hitBlock",m.block(level,pos))
            .field("blockFace",dir).field("hitBlockPermutation",new Permutation(state)));
        emit("playerStartBreakingBlock",m->new Event(false).field("player",m.entity(p)).field("block",m.block(level,pos))
            .field("dimension",m.dimension(level)).field("face",dir).field("heldItemStack",stack(p.getMainHandItem()))
            .field("blockPermutation",new Permutation(state)));
    }
    static void redstone(ServerPlayer p,BlockPos pos){
        if(!listening("buttonPush","leverAction"))return;
        var level=p.serverLevel();var prior=level.getBlockState(pos);
        boolean button=prior.getBlock() instanceof ButtonBlock;
        if(!button&&!(prior.getBlock() instanceof LeverBlock))return;
        later(()->{
            if(!valid(level,pos))return;
            var now=level.getBlockState(pos);
            if(now.getBlock()!=prior.getBlock()||now.getValue(BlockStateProperties.POWERED)==prior.getValue(BlockStateProperties.POWERED))return;
            boolean powered=now.getValue(BlockStateProperties.POWERED);
            if(!button||powered)emit(button?"buttonPush":"leverAction",m->new Event(false)
                .field("block",m.block(level,pos)).field("dimension",m.dimension(level))
                .field(button?"source":"player",m.entity(p)).field("isPowered",powered));
        });
    }
}
