// Keep inventory, UI and storage behavior in the same source on every modern target.
module.exports=(src,n)=>{
 let s=src['StorageBlock.java']
 s=s.replaceAll('ITEM.getValue(', 'ITEM.get(')
 if(n<=20)s=s.replace('stack.set(net.minecraft.core.component.DataComponents.CUSTOM_NAME,','stack.setHoverName(')
 if(n<=16)s=s.replace(/    @Override public <T extends BlockEntity> BlockEntityTicker[^]*?    final class Box/, '    final class Box')
    .replace('implements Machine.Port {','implements Machine.Port,TickableBlockEntity {\n        public void tick(){if(level!=null&&!level.isClientSide)step();}')
 if(n>=17)s=s.replace('BlockEntityType.class.getDeclaredConstructors()', 'BlockEntityType.Builder.class.getDeclaredMethods()')
   .replace('args[1]!=Set.class','args[1]!=Block[].class')
   .replace('ctor.setAccessible(true);','')
   .replace('ctor.newInstance(factory,Collections.singleton(this))','((BlockEntityType.Builder<?>)ctor.invoke(null,factory,new Block[]{this})).build(null)')
 else s=s.replace(/    \/\/ 1\.21\.4 removed[^]*?    @Override public BlockEntity newBlockEntity/,
    '    private BlockEntityType<Box> buildType(){return BlockEntityType.Builder.of(Box::new,this).build(null);}\n    @Override public BlockEntity newBlockEntity')
 if(n<=20)s=s.replace('useWithoutItem(', 'use(').replace('Player player,BlockHitResult','Player player,InteractionHand hand,BlockHitResult')
   .replaceAll(',HolderLookup.Provider lookup','').replaceAll(',lookup)',' )')
   .replaceAll('loadAdditional(', 'load(')
   .replace('protected void load(', 'public void load(')
 if(n<=17)s=s.replaceAll('saveAdditional(', 'save(').replace('protected void save(', 'public CompoundTag save(')
   .replace('ContainerHelper.saveAllItems(tag,stacks );','ContainerHelper.saveAllItems(tag,stacks);return tag;')
 if(n<=16)s=s.replace('newBlockEntity(BlockPos pos,BlockState state){return new Box(pos,state);}', 'newBlockEntity(BlockGetter level){return new Box();}')
   .replace('Box(BlockPos pos,BlockState state){super(StorageBlock.this.type,pos,state);}', 'Box(){super(StorageBlock.this.type);}')
   .replace('Builder.of(Box::new','Builder.of(()->new Box()')
 if(n===16)s=s.replace('void load(CompoundTag tag)','void load(BlockState state,CompoundTag tag)').replace('super.load(tag )','super.load(state,tag)')
 if(n<=15)s=s.replace('    @Override public InteractionResult use(', '    @Override public int getLightEmission(BlockState state){return glow;}\n    @Override public InteractionResult use(')
   .replace('private final BlockStorage values=', 'public boolean isEmpty(){for(ItemStack item:stacks)if(!item.isEmpty())return false;return true;}\n        private final BlockStorage values=')
 if(n===14)s=s.replace('InteractionResult use(', 'boolean use(').replace('InteractionResult.SUCCESS','true').replace('InteractionResult.PASS','false')
 src['StorageBlock.java']=s
}
