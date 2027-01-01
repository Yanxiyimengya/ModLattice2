package org.modlattice.items.mixin;

import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.projectile.ThrowableProjectile;
import net.minecraft.world.phys.HitResult;
import org.modlattice.items.ScriptHooks;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Unique;
import org.spongepowered.asm.mixin.injection.*;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

// The base onHit is abstract before 1.16. Observe its call in tick without
// redirecting the virtual call or changing what the projectile receives.
@Mixin(ThrowableProjectile.class)
abstract class ThrownMixin {
    @Unique private Runnable modlattice$thrownHit;
    @ModifyArg(method="TICK",at=@At(value="INVOKE",target="ON_HIT"),index=0,remap=false,require=1)
    private HitResult modlattice$capture(HitResult result){
        modlattice$thrownHit=ScriptHooks.impact((Entity)(Object)this,result);
        return result;
    }
    @Inject(method="TICK",at=@At(value="INVOKE",target="ON_HIT",shift=At.Shift.AFTER),remap=false,require=1)
    private void modlattice$notify(CallbackInfo ci){
        Runnable callback=modlattice$thrownHit;
        modlattice$thrownHit=null;
        if(callback!=null)callback.run();
    }
}
