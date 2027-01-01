package org.modlattice.items.mixin;

import net.minecraft.world.entity.projectile.Projectile;
import net.minecraft.world.phys.HitResult;
import org.modlattice.items.ScriptHooks;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Unique;
import org.spongepowered.asm.mixin.injection.*;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

@Mixin(Projectile.class)
abstract class ProjectileMixin {
    @Unique private Runnable modlattice$hit;

    @Inject(method={"onHit(Lnet/minecraft/world/phys/HitResult;)V","method_7488(Lnet/minecraft/class_239;)V"},
        at=@At("HEAD"),remap=false,require=1)
    private void modlattice$incoming(HitResult hit,CallbackInfo ci){
        modlattice$hit=ScriptHooks.impact((Projectile)(Object)this,hit);
    }

    @Inject(method={"onHit(Lnet/minecraft/world/phys/HitResult;)V","method_7488(Lnet/minecraft/class_239;)V"},
        at=@At("RETURN"),remap=false,require=1)
    private void modlattice$impact(HitResult hit,CallbackInfo ci){
        var done=modlattice$hit;
        modlattice$hit=null;
        if(done!=null)done.run();
    }
}
