package org.modlattice.items.mixin;

import java.util.List;
import net.minecraft.core.BlockPos;
import net.minecraft.world.level.ServerExplosion;
import org.modlattice.items.ScriptHooks;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Unique;
import org.spongepowered.asm.mixin.injection.*;
import org.spongepowered.asm.mixin.injection.callback.*;

@Mixin(ServerExplosion.class)
abstract class ExplosionMixin {
    @Unique private Runnable modlattice$finish;

    // Reuse the game's actual raycast list. Recomputing it would consume random
    // numbers and could give the script a different set of affected blocks.
    @Inject(method={"explode()V","method_61737()V"},at={
        // Forge and NeoForge pass the list to their detonation hooks.
        @At(value="INVOKE",target="Lnet/minecraft/world/level/ServerExplosion;hurtEntities(Ljava/util/List;)V"),
        @At(value="INVOKE",target="Lnet/minecraft/class_9892;method_61741()V")},
        locals=LocalCapture.CAPTURE_FAILHARD,cancellable=true,remap=false,require=1,allow=1)
    private void modlattice$before(CallbackInfo ci,List<BlockPos> candidates){
        modlattice$finish=ScriptHooks.explosion((ServerExplosion)(Object)this,candidates);
        if(modlattice$finish==ScriptHooks.CANCEL){
            modlattice$finish=null;
            ci.cancel();
        }
    }

    @Inject(method={"explode()V","method_61737()V"},at=@At("RETURN"),remap=false,require=1)
    private void modlattice$after(CallbackInfo ci){
        var finish=modlattice$finish;
        modlattice$finish=null;
        if(finish!=null)finish.run();
    }
}
