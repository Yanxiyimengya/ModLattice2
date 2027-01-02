package org.modlattice.items;

import com.google.gson.JsonObject;
import java.util.*;
import java.util.function.BiConsumer;
import net.minecraft.core.*;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.network.chat.Component;
import net.minecraft.world.*;
import net.minecraft.world.entity.player.*;
import net.minecraft.world.inventory.*;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.level.*;
import net.minecraft.world.level.block.*;
import net.minecraft.world.level.block.entity.*;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.phys.BlockHitResult;
import net.minecraft.world.phys.shapes.*;

final class StorageBlock extends Block implements EntityBlock {
    private final VoxelShape collision,selection;
    private final int rows,glow;
    private final boolean open;
    private final Machine.Plan plan;
    private BlockEntityType<Box> type;
    StorageBlock(Properties settings,VoxelShape collision,VoxelShape selection,JsonObject config,int glow){
        super(settings);
        this.collision=collision;this.selection=selection;this.glow=glow;
        rows=config.get("rows").getAsInt();
        open=config.get("open").getAsBoolean();
        plan=Machine.Plan.from(config);
    }
    @Override public VoxelShape getCollisionShape(BlockState state,BlockGetter level,BlockPos pos,CollisionContext context){return collision;}
    @Override public VoxelShape getShape(BlockState state,BlockGetter level,BlockPos pos,CollisionContext context){return selection;}
    static void register(BiConsumer<ResourceLocation,BlockEntityType<?>> register){
        Items.blocks.forEach((id,block)->{
            if(block instanceof StorageBlock){
                StorageBlock storage=(StorageBlock)block;
                storage.type=storage.buildType();
                register.accept(id,storage.type);
            }
        });
    }
    // 1.21.4 removed Builder. The two-argument factory interface is package-private
    // in vanilla mappings. Resolve by signature so class and method remapping is safe.
    @SuppressWarnings("unchecked")
    private BlockEntityType<Box> buildType(){
        try{
            for(var ctor:BlockEntityType.class.getDeclaredConstructors()){
                Class<?>[] args=ctor.getParameterTypes();
                if(args.length!=2||args[1]!=Set.class||!args[0].isInterface())continue;
                var factory=java.lang.reflect.Proxy.newProxyInstance(args[0].getClassLoader(),new Class<?>[]{args[0]},
                    (proxy,method,a)->new Box((BlockPos)a[0],(BlockState)a[1]));
                ctor.setAccessible(true);
                return (BlockEntityType<Box>)ctor.newInstance(factory,Collections.singleton(this));
            }
            throw new NoSuchMethodException("BlockEntityType(factory, Set)");
        }catch(ReflectiveOperationException e){throw new IllegalStateException(e);}
    }
    @Override public BlockEntity newBlockEntity(BlockPos pos,BlockState state){return new Box(pos,state);}
    @Override public InteractionResult useWithoutItem(BlockState state,Level level,BlockPos pos,Player player,BlockHitResult hit){
        if(!open)return InteractionResult.PASS;
        if(!level.isClientSide&&level.getBlockEntity(pos) instanceof Box)player.openMenu((Box)level.getBlockEntity(pos));
        return InteractionResult.SUCCESS;
    }
    @Override public void onRemove(BlockState state,Level level,BlockPos pos,BlockState next,boolean moving){
        if(next.getBlock()!=this&&!level.isClientSide&&level.getBlockEntity(pos) instanceof Box){
            Box box=(Box)level.getBlockEntity(pos);
            Containers.dropContents(level,pos,box);
            box.clearContent();
        }
        super.onRemove(state,level,pos,next,moving);
    }
    @Override public <T extends BlockEntity> BlockEntityTicker<T> getTicker(Level world,BlockState state,BlockEntityType<T> kind){
        if(plan==null||world.isClientSide||kind!=type)return null;
        return (l,p,s,b)->((Box)b).step();
    }
    final class Box extends RandomizableContainerBlockEntity implements Machine.Port {
        final Machine machine=plan==null?null:new Machine(plan);
        private NonNullList<ItemStack> stacks=NonNullList.withSize(rows*9,ItemStack.EMPTY);
        private final BlockStorage values=new BlockStorage();
        Box(BlockPos pos,BlockState state){super(StorageBlock.this.type,pos,state);}
        @Override protected Component getDefaultName(){return plan==null?StorageBlock.this.getName():Component.literal(plan.title);}
        void step(){if(machine!=null)machine.tick(this);}
        String id(ItemStack item){return item.isEmpty()?null:BuiltInRegistries.ITEM.getKey(item.getItem()).toString();}
        public String inputId(){return id(stacks.get(plan.input));}
        public int inputCount(){return stacks.get(plan.input).getCount();}
        public void dirty(){setChanged();}
        public boolean canPlaceItem(int i,ItemStack item){
            return plan==null||i==plan.input&&plan.recipes.containsKey(id(item));
        }
        private ItemStack product;
        public boolean fits(Machine.Recipe r){
            product=new ItemStack(BuiltInRegistries.ITEM.getValue(ResourceLocation.parse(r.output)),r.give);
            ItemStack old=stacks.get(plan.output);
            return r.output.equals(id(product))&&r.give+old.getCount()<=product.getMaxStackSize()
                &&(old.isEmpty()||ScriptInventory.same(old,product));
        }
        public void process(Machine.Recipe r){
            stacks.get(plan.input).shrink(r.take);
            ItemStack old=stacks.get(plan.output);
            if(old.isEmpty())stacks.set(plan.output,product);else old.grow(r.give);
        }
        ItemStack icon(String item,String name,int count){
            ItemStack stack=new ItemStack(BuiltInRegistries.ITEM.getValue(ResourceLocation.parse("minecraft:"+item)),count);
            stack.set(net.minecraft.core.component.DataComponents.CUSTOM_NAME,Component.literal(name));
            return stack;
        }
        // Decorations are server-owned menu slots. They never enter the block's
        // inventory, save file, automation, drops or the player's shift-click path.
        final class Panel extends ChestMenu {
            final SimpleContainer display=new SimpleContainer(27);
            final String[] last=new String[2];
            Panel(int id,Inventory inv){
                super(MenuType.GENERIC_9x3,id,inv,Box.this,3);
                for(int i=0;i<27;i++)if(i!=plan.input&&i!=plan.output){
                    Slot slot=new Slot(display,i,8+i%9*18,18+i/9*18){
                        public boolean mayPickup(Player player){return false;}
                        public boolean mayPlace(ItemStack stack){return false;}
                    };
                    slot.index=i;slots.set(i,slot);
                    display.setItem(i,icon("gray_stained_glass_pane"," ",1));
                }
                refresh(false);refresh(true);
            }
            void refresh(boolean power){
                int n=power?1:0,i=power?plan.energy:plan.progress;
                String name=machine.label(power);
                if(name.equals(last[n]))return;
                last[n]=name;
                display.setItem(i,icon(power?"redstone":"clock",name,machine.gauge(power)));
            }
            @Override public void broadcastChanges(){refresh(false);refresh(true);super.broadcastChanges();}
            @Override public ItemStack quickMoveStack(Player p,int i){
                if(i<27)return i==plan.input||i==plan.output?super.quickMoveStack(p,i):ItemStack.EMPTY;
                Slot from=slots.get(i);
                ItemStack s=from.getItem(),copy=s.copy();
                if(!canPlaceItem(plan.input,s)||!moveItemStackTo(s,plan.input,plan.input+1,false))return ItemStack.EMPTY;
                if(s.isEmpty())from.set(ItemStack.EMPTY);else from.setChanged();
                return copy;
            }
        }
        @Override public int getContainerSize(){return stacks.size();}
        @Override protected NonNullList<ItemStack> getItems(){return stacks;}
        @Override protected void setItems(NonNullList<ItemStack> items){stacks=items;}
        @Override protected AbstractContainerMenu createMenu(int id,Inventory inventory){
            if(machine!=null)return new Panel(id,inventory);
            MenuType<?>[] menus={MenuType.GENERIC_9x1,MenuType.GENERIC_9x2,MenuType.GENERIC_9x3,
                MenuType.GENERIC_9x4,MenuType.GENERIC_9x5,MenuType.GENERIC_9x6};
            int height=stacks.size()/9;
            return new ChestMenu(menus[height-1],id,inventory,this,height);
        }
        @Override protected void loadAdditional(CompoundTag tag,HolderLookup.Provider lookup){
            super.loadAdditional(tag,lookup);
            values.load(tag.getString("MLData"));
            if(machine!=null)machine.load(tag.getString("MLMachine"));
            stacks=NonNullList.withSize(Math.max(rows*9,Math.min(6,tag.getInt("MLSize")/9)*9),ItemStack.EMPTY);
            ContainerHelper.loadAllItems(tag,stacks,lookup);
        }
        @Override protected void saveAdditional(CompoundTag tag,HolderLookup.Provider lookup){
            super.saveAdditional(tag,lookup);
            tag.putString("MLData",values.save());
            if(machine!=null)tag.putString("MLMachine",machine.save());
            tag.putInt("MLSize",stacks.size());
            ContainerHelper.saveAllItems(tag,stacks,lookup);
        }
        ScriptVM.Obj view(Level world,BlockPos p){
            return values.view(()->world.hasChunkAt(p)&&world.getBlockEntity(p)==this,getContainerSize(),
                i->getItem(i).isEmpty()?null:BuiltInRegistries.ITEM.getKey(getItem(i).getItem()).toString(),
                i->getItem(i).getCount(),(x,y)->Collections.swap(stacks,x,y),this::setChanged,machine);
        }
    }
}
