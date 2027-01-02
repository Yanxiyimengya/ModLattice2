// Additional client verification at the two ends of the support matrix.
// Trigger the registered block's actual use hook on the integrated server,
// then wait for the native menu and the synchronized last slot on the client.
module.exports=(src,v)=>{
 if(!['1.21.4','1.12.2'].includes(v))throw Error('Menu probe targets 1.21.4 and 1.12.2')
 const classic=v==='1.12.2'
 const use=classic?[
   'var level=player.getServerWorld();',
   'var state=level.getBlockState(storagePos);',
   'require(state.getBlock().onBlockActivated(level,storagePos,state,player,EnumHand.MAIN_HAND,EnumFacing.UP,0,1,0),"use");'
 ]:[
   'var level=p.getServerWorld();',
   'var hit=new net.minecraft.util.hit.BlockHitResult(net.minecraft.util.math.Vec3d.ofCenter(storagePos),net.minecraft.util.math.Direction.UP,storagePos,false);',
   'require(level.getBlockState(storagePos).onUse(level,p,hit).isAccepted(),"use");'
 ]
 const show=classic?[
   'if(mc.currentScreen instanceof net.minecraft.client.gui.inventory.GuiChest){',
   '    if(++menuTicks<20)return;',
   '    var slots=mc.player.openContainer.inventorySlots;',
   '    require(slots.size()==54&&slots.get(17).getStack().getCount()==3,"menu sync");',
   '    ScreenShotHelper.saveScreenshot(new File("."),"menu.png",mc.displayWidth,mc.displayHeight,mc.getFramebuffer());',
   '    mc.player.closeScreen();menuPassed=true;return;'
 ]:[
   'if(mc.currentScreen instanceof net.minecraft.client.gui.screen.ingame.GenericContainerScreen){',
   '    if(++menuTicks<20)return;',
   '    var slots=mc.player.currentScreenHandler.slots;',
   '    require(slots.size()==54&&slots.get(17).getStack().getCount()==3,"menu sync");',
   '    ScreenshotRecorder.saveScreenshot(new File("."),"menu.png",mc.getFramebuffer(),t->{});',
   '    mc.currentScreen.close();menuPassed=true;return;'
 ]
 return src.replace('int ticks,frames','BlockPos storagePos; boolean menuPassed; int menuTicks; int ticks,frames')
   .replace('world.setBlockState(pos,block.getDefaultState());','storagePos=pos;world.setBlockState(pos,block.getDefaultState());')
   .replace('answered=true;',use.join('\n                ')+'\n                answered=true;')
   .replace('if(entity<0||mc.world==null',[
     'if(answered&&!menuPassed){',
     '    '+show.join('\n        '),
     '    }',
     '    if(++menuTicks>240)throw new AssertionError("Missing inventory screen");',
     '    return;',
     '}',
     'if(entity<0||mc.world==null'
   ].join('\n        '))
}
