package org.modlattice.items.mixin;

import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.item.BlockItem;
import net.minecraft.world.item.context.BlockPlaceContext;
import net.minecraft.world.level.block.state.BlockState;
import org.modlattice.items.ScriptHooks;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.*;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

// Only installed on Fabric. Forge and NeoForge provide EntityPlaceEvent.
@Mixin(BlockItem.class)
abstract class FabricPlacementMixin {
    @Inject(method="method_7708(Lnet/minecraft/class_1750;Lnet/minecraft/class_2680;)Z",
        at=@At("RETURN"),remap=false,require=1)
    private void modlattice$placed(BlockPlaceContext ctx,BlockState state,CallbackInfoReturnable<Boolean> ci){
        if(ci.getReturnValueZ()&&ctx.getPlayer() instanceof ServerPlayer player)
            ScriptHooks.placed(player,ctx.getClickedPos().immutable(),state);
    }
}
