package org.modlattice.items.mixin;

import org.modlattice.items.ScriptHooks;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.level.Explosion;
import net.minecraft.world.level.Level;
import org.spongepowered.asm.mixin.*;
import org.spongepowered.asm.mixin.injection.*;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

@Mixin(Explosion.class)
abstract class ExplosionMixin {
    @Shadow(remap=false) @Final private Level LEVEL_FIELD;
    @Unique private Runnable modlattice$finish;
    @Inject(method="EXPLODE_METHOD",at=@At(value="INVOKE",
        target="Lit/unimi/dsi/fastutil/objects/ObjectArrayList;addAll(Ljava/util/Collection;)Z",shift=At.Shift.AFTER),
        cancellable=true,remap=false,require=1)
    private void modlattice$before(CallbackInfo ci){
        if(!(LEVEL_FIELD instanceof ServerLevel world))return;
        var blast=(Explosion)(Object)this;
        modlattice$finish=ScriptHooks.explosion(world,blast,blast.getToBlow());
        if(modlattice$finish==ScriptHooks.CANCEL){
            blast.getToBlow().clear();
            ci.cancel();
        }
    }
    @Inject(method="FINISH_METHOD",at=@At("HEAD"),remap=false,cancellable=true,require=1)
    private void modlattice$cancel(boolean particles,CallbackInfo ci){
        if(modlattice$finish==ScriptHooks.CANCEL)ci.cancel();
    }
    @Inject(method="FINISH_METHOD",at=@At("RETURN"),remap=false,require=1)
    private void modlattice$after(boolean particles,CallbackInfo ci){
        var finish=modlattice$finish;
        modlattice$finish=null;
        if(finish!=null&&finish!=ScriptHooks.CANCEL)finish.run();
    }
}
