package org.modlattice.items;

import java.util.*;
import net.minecraft.core.BlockPos;
import net.minecraft.server.level.*;
import net.minecraft.world.entity.projectile.Projectile;
import net.minecraft.world.level.*;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.phys.*;
import static org.modlattice.items.ScriptObjects.*;
import static org.modlattice.items.ScriptVM.*;
import static org.modlattice.items.Scripts.*;

// The injected methods run in Minecraft packages. Expose only these entry points.
public final class ScriptHooks {
    private ScriptHooks(){}
    public static final Runnable CANCEL=()->{};

    public static void placed(ServerPlayer player,BlockPos pos,BlockState state){
        var level=player.serverLevel();
        if(!activeLevel(level)||!listening("playerPlaceBlock"))return;
        // Fabric's successful block write precedes BlockItem's final data and
        // setPlacedBy calls. Wait for the completed placement before notifying.
        deferPlacement(()->{
            if(player.serverLevel()==level&&!player.hasDisconnected()&&valid(level,pos)&&level.getBlockState(pos).is(state.getBlock()))
                place(player,pos);
        });
    }

    public static Runnable impact(Projectile projectile,HitResult hit){
        if(!(projectile.level() instanceof ServerLevel level)||!activeLevel(level))return null;
        boolean block=hit.getType()==HitResult.Type.BLOCK;
        String signal=block?"projectileHitBlock":"projectileHitEntity";
        if(hit.getType()==HitResult.Type.MISS||!listening(signal))return null;
        var owner=projectile.getOwner();
        var direction=projectile.getDeltaMovement().normalize();
        var location=hit.getLocation();
        return ()->emit(signal,m->{
            Obj event=new Event(false).field("projectile",m.entity(projectile)).field("source",m.entity(owner))
                .field("dimension",m.dimension(level)).field("location",point(location)).field("hitVector",point(direction));
            if(hit instanceof BlockHitResult b){
                var pos=b.getBlockPos();
                var info=new Host().field("block",m.block(level,pos)).field("face",title(b.getDirection().getName()))
                    .field("faceLocation",point(location.subtract(Vec3.atLowerCornerOf(pos))));
                return event.fn("getBlockHit",a->info);
            }
            var info=new Host().field("entity",m.entity(((EntityHitResult)hit).getEntity()));
            return event.fn("getEntityHit",a->info);
        });
    }

    public static Runnable explosion(ServerExplosion blast,List<BlockPos> candidates){
        var level=blast.level();
        if(!activeLevel(level)||!listening("before.explosion","explosion","blockExplode"))return null;
        var state=new Blast(blast);
        if(blast.getBlockInteraction()!=Explosion.BlockInteraction.KEEP){
            for(var p:candidates){
                if(!valid(level,p))continue;
                var prior=level.getBlockState(p);
                if(!prior.isAir())state.blocks.put(p.immutable(),prior);
            }
        }
        boolean cancel;
        try{cancel=emit("before.explosion",m->state.event(m,true));}
        finally{state.open=false;}
        if(cancel)return CANCEL;
        if(state.filtered)candidates.removeIf(p->!state.blocks.containsKey(p));
        if(!listening("explosion","blockExplode"))return null;
        return state::finish;
    }

    private static final class Blast {
        final ServerLevel level;
        final net.minecraft.world.entity.Entity source;
        final Map<BlockPos,BlockState> blocks=new LinkedHashMap<>();
        boolean open=true,filtered;
        Blast(ServerExplosion blast){
            level=blast.level();
            source=blast.getDirectSourceEntity();
        }
        Obj event(Scripts m,boolean before){
            var identity=new IdentityHashMap<Obj,BlockPos>();
            var views=new HashMap<BlockPos,Obj>();
            Obj event=new Event(before).field("source",m.entity(source)).field("dimension",m.dimension(level));
            event.fn("getImpactedBlocks",a->{
                var list=new ArrayList<Obj>();
                for(var p:blocks.keySet()){
                    charge(96);
                    var block=views.computeIfAbsent(p,key->m.block(level,key));
                    if(block!=null){identity.put(block,p);list.add(block);}
                }
                return list;
            });
            if(before)event.fn("setImpactedBlocks",a->{
                if(!open||a.length!=1||!(a[0] instanceof List<?> list))throw new IllegalArgumentException("Expected current explosion blocks");
                var keep=new HashSet<BlockPos>();
                for(var item:list){
                    charge(16);
                    var pos=identity.get(item);
                    if(pos==null||!blocks.containsKey(pos))throw new IllegalArgumentException("Block outside explosion");
                    keep.add(pos);
                }
                blocks.keySet().retainAll(keep);
                filtered=true;
                return null;
            });
            return event;
        }
        void finish(){
            blocks.entrySet().removeIf(e->!valid(level,e.getKey())||level.getBlockState(e.getKey())==e.getValue());
            if(listening("blockExplode"))for(var entry:blocks.entrySet()){
                emit("blockExplode",m->new Event(false).field("source",m.entity(source)).field("dimension",m.dimension(level))
                    .field("block",m.block(level,entry.getKey())).field("explodedBlockPermutation",new Permutation(entry.getValue())));
            }
            emit("explosion",m->event(m,false));
        }
    }
}
