package org.modlattice.items;

import java.util.UUID;
import net.minecraft.world.entity.*;
import net.minecraft.world.level.Level;
import net.minecraft.world.damagesource.DamageSource;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.network.syncher.*;

/** Transient visual, never a living mob. No pathfinding, drops, spawn egg or saved NBT. */
final class Effect extends Entity {
    static final EntityDataAccessor<Long> START=SynchedEntityData.defineId(Effect.class,EntityDataSerializers.LONG);
    static final EntityDataAccessor<String> LINK=SynchedEntityData.defineId(Effect.class,EntityDataSerializers.STRING);
    static final boolean DEBUG=Boolean.getBoolean("modlattice.trace");
    final int ttl;
    UUID owner;
    String socket;
    @Override public void onSyncedDataUpdated(EntityDataAccessor<?> key){
        super.onSyncedDataUpdated(key);
        if(key==LINK&&level().isClientSide){
            var link=entityData.get(LINK);
            int split=link.indexOf(':');
            if(split>0){
                socket=link.substring(0,split);
                owner=UUID.fromString(link.substring(split+1));
                trace("receive");
            }
        }
    }
    boolean drawn;
    int culled;
    Effect(EntityType<? extends Effect> type,Level level,int ttl){
        super(type,level);
        this.ttl=ttl;
        noPhysics=true;
        setNoGravity(true);
        setInvulnerable(true);
        if(!level.isClientSide)entityData.set(START,level.getGameTime());
    }
    protected void defineSynchedData(SynchedEntityData.Builder b){
        b.define(START,-1L).define(LINK,"");
    }
    @Override public boolean addTag(String tag){
        if(tag.startsWith("mlfx:") && level() instanceof ServerLevel server){
            var fields=tag.split(":",3);
            if(fields.length!=3||!fields[1].matches("head|body|back|rightHand|leftHand|rightFoot|leftFoot"))return false;
            UUID id;
            try{id=UUID.fromString(fields[2]);}catch(IllegalArgumentException ex){return false;}
            var player=server.getPlayerByUUID(id);
            if(player==null||!player.isAlive())return false;
            owner=id;
            entityData.set(LINK,fields[1]+":"+id);
        }
        return super.addTag(tag);
    }
    void trace(String stage){
        if(DEBUG)System.out.println("[MLFX] "+stage+" "+getStringUUID()+" "+getType().getDescriptionId()+" "+tickCount+" "+culled+
            " "+Math.round(getX()*100)+" "+Math.round(getY()*100)+" "+Math.round(getZ()*100));
    }
    @Override public void tick(){
        super.tick();
        if(tickCount==1&&!level().isClientSide)trace("spawn");
        if(level() instanceof ServerLevel l){
            if(l.getGameTime()-entityData.get(START)>=ttl){trace("expire");discard();return;}
            if(owner!=null){
                var p=l.getPlayerByUUID(owner);
                if(p==null||!p.isAlive()){trace("detach");discard();}
            }
        }
    }
    @Override public boolean shouldRenderAtSqrDistance(double d){return d<160*160;}
    @Override public boolean hurtServer(ServerLevel l,DamageSource s,float n){return false;}
    @Override public boolean isAttackable(){return false;}
    @Override public boolean isPickable(){return false;}
    @Override public boolean isPushable(){return false;}
    @Override protected void readAdditionalSaveData(CompoundTag t){}
    @Override protected void addAdditionalSaveData(CompoundTag t){}
}
