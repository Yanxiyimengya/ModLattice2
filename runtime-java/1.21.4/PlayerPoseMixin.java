package org.modlattice.items.mixin;

import net.minecraft.client.model.PlayerModel;
import net.minecraft.client.renderer.entity.state.PlayerRenderState;
import org.modlattice.items.PlayerPoses;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.*;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

@Mixin(PlayerModel.class)
abstract class PlayerPoseMixin {
    // Mojang and Fabric intermediary descriptors for the locked 1.21.4 target.
    @Inject(method={"setupAnim(Lnet/minecraft/client/renderer/entity/state/PlayerRenderState;)V",
        "method_62110(Lnet/minecraft/class_10055;)V"},at=@At("RETURN"),require=1,remap=false)
    private void modlattice$pose(PlayerRenderState state,CallbackInfo ci){
        PlayerPoses.apply((PlayerModel)(Object)this,state);
    }
}
