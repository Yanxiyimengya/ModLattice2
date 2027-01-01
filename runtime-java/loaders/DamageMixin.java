package org.modlattice.items.mixin;

import net.minecraft.world.entity.LivingEntity;
import net.minecraft.world.damagesource.DamageSource;
import org.modlattice.items.Scripts;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.*;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

// Fabric API for 1.20.1 provides ALLOW_DAMAGE but has no AFTER_DAMAGE callback.
@Mixin(LivingEntity.class)
abstract class DamageMixin {
    @Inject(method="method_5643(Lnet/minecraft/class_1282;F)Z",at=@At("RETURN"),require=1,remap=false)
    private void modlattice$damage(DamageSource source,float amount,CallbackInfoReturnable<Boolean> ci){
        if(ci.getReturnValueZ())Scripts.hurt((LivingEntity)(Object)this,source,amount,false);
    }
}
