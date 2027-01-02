package org.modlattice.portable;

import java.util.Collections;
import net.minecraft.tileentity.*;
import net.minecraft.inventory.*;
import net.minecraft.entity.player.*;
import net.minecraft.util.NonNullList;
import net.minecraft.util.ResourceLocation;
import net.minecraftforge.fml.common.registry.ForgeRegistries; // @..12
import net.minecraftforge.registries.ForgeRegistries; // @13..
import net.minecraft.nbt.NBTTagCompound;
import net.minecraft.item.ItemStack;
import net.minecraft.util.math.BlockPos;
import net.minecraft.world.World;
import net.minecraft.util.text.*;

// Classic Forge uses one TileEntity class per project. Persist the row count
// alongside the item list because chunk loading uses a no-argument factory.
public final class ClassicBox extends TileEntityLockableLoot implements net.minecraft.util.ITickable,Machine.Port {
    static TileEntityType<ClassicBox> type; // @13..
    private NonNullList<ItemStack> items;
    private final BlockStorage values=new BlockStorage();
    public ClassicBox(){this(3);}
    public ClassicBox(int rows){
        super(type); // @13..
        items=NonNullList.withSize(rows*9,ItemStack.EMPTY);
    }
    public int getSizeInventory(){return items.size();}
    public int getInventoryStackLimit(){return 64;}
    public String getGuiID(){return "minecraft:chest";}
    public boolean isEmpty(){for(ItemStack s:items)if(!s.isEmpty())return false;return true;}
    protected NonNullList<ItemStack> getItems(){return items;}
    protected void setItems(NonNullList<ItemStack> items){this.items=items;}
    private Machine machine;
    private String pending="";
    private Machine.Plan plan;
    private boolean resolved;
    private Machine unit(){
        if(!resolved&&world!=null){
            plan=ForgeContent.machines.get(world.getBlockState(pos).getBlock());
            resolved=true;
            if(plan!=null){
                machine=new Machine(plan);machine.load(pending);
            }
        }
        return machine;
    }
    public void update(){if(!world.isRemote&&unit()!=null)machine.tick(this);} // @..12
    public void tick(){if(!world.isRemote&&unit()!=null)machine.tick(this);} // @13..
    public String getName(){return unit()==null?world.getBlockState(pos).getBlock().getLocalizedName():plan.title;} // @..12
    public boolean hasCustomName(){return unit()!=null||super.hasCustomName();} // @..12
    public ITextComponent getName(){return unit()==null?new TextComponentTranslation(world.getBlockState(pos).getBlock().getTranslationKey()):new TextComponentString(plan.title);} // @13..
    public Container createContainer(InventoryPlayer inv,EntityPlayer player){
        return unit()==null?new ContainerChest(inv,this,player):new Panel(inv,player);
    }
    private String id(ItemStack s){return s.isEmpty()?null:s.getItem().getRegistryName().toString();}
    public String inputId(){return id(items.get(plan.input));}
    public int inputCount(){return items.get(plan.input).getCount();}
    public void dirty(){markDirty();}
    public boolean isItemValidForSlot(int i,ItemStack s){
        return unit()==null||i==plan.input&&plan.recipes.containsKey(id(s));
    }
    private ItemStack product;
    public boolean fits(Machine.Recipe r){
        net.minecraft.item.Item item=ForgeRegistries.ITEMS.getValue(new ResourceLocation(r.output));
        if(item==null)return false;
        product=new ItemStack(item,r.give);
        ItemStack old=items.get(plan.output);
        return r.output.equals(id(product))&&old.getCount()+r.give<=product.getMaxStackSize()
            &&(old.isEmpty()||ItemStack.areItemsEqual(old,product)&&ItemStack.areItemStackTagsEqual(old,product));
    }
    public void process(Machine.Recipe r){
        items.get(plan.input).shrink(r.take);
        ItemStack old=items.get(plan.output);
        if(old.isEmpty())items.set(plan.output,product);else old.grow(r.give);
    }
    ItemStack icon(String item,String name,int count){
        ItemStack stack=new ItemStack(ForgeRegistries.ITEMS.getValue(new ResourceLocation("minecraft",item)),count);
        return stack.setStackDisplayName(name); // @..12
        return stack.setDisplayName(new TextComponentString(name)); // @13..
    }
    final class Panel extends ContainerChest {
        final InventoryBasic display=new InventoryBasic(new TextComponentString(""),27);
        final String[] last=new String[2];
        Panel(InventoryPlayer inv,EntityPlayer p){
            super(inv,ClassicBox.this,p);
            for(int i=0;i<27;i++)if(i!=plan.input&&i!=plan.output){
                Slot slot=new Slot(display,i,8+i%9*18,18+i/9*18){
                    public boolean canTakeStack(EntityPlayer player){return false;}
                    public boolean isItemValid(ItemStack stack){return false;}
                };
                slot.slotNumber=i;inventorySlots.set(i,slot);
                display.setInventorySlotContents(i,icon("stained_glass_pane"," ",1)); // @..12
                display.setInventorySlotContents(i,icon("gray_stained_glass_pane"," ",1)); // @13..
            }
            refresh(false);refresh(true);
        }
        void refresh(boolean power){
            int n=power?1:0,i=power?plan.energy:plan.progress;
            String name=machine.label(power);
            if(name.equals(last[n]))return;
            last[n]=name;
            display.setInventorySlotContents(i,icon(power?"redstone":"clock",name,machine.gauge(power)));
        }
        @Override public void detectAndSendChanges(){refresh(false);refresh(true);super.detectAndSendChanges();}
        @Override public ItemStack transferStackInSlot(EntityPlayer p,int i){
            if(i<27)return i==plan.input||i==plan.output?super.transferStackInSlot(p,i):ItemStack.EMPTY;
            Slot from=inventorySlots.get(i);
            ItemStack s=from.getStack(),copy=s.copy();
            if(!isItemValidForSlot(plan.input,s)||!mergeItemStack(s,plan.input,plan.input+1,false))return ItemStack.EMPTY;
            if(s.isEmpty())from.putStack(ItemStack.EMPTY);else from.onSlotChanged();
            return copy;
        }
    }
    public void readFromNBT(NBTTagCompound tag){super.readFromNBT(tag); // @..12
    public void read(NBTTagCompound tag){super.read(tag); // @13..
        values.load(tag.getString("MLData"));
        pending=tag.getString("MLMachine");
        resolved=false;machine=null;
        int rows=Math.max(1,Math.min(6,tag.getInteger("MLRows"))); // @..12
        int rows=Math.max(1,Math.min(6,tag.getInt("MLRows"))); // @13..
        items=NonNullList.withSize(rows*9,ItemStack.EMPTY);
        ItemStackHelper.loadAllItems(tag,items);
    }
    public NBTTagCompound writeToNBT(NBTTagCompound tag){super.writeToNBT(tag); // @..12
        tag.setInteger("MLRows",items.size()/9); // @..12
    public NBTTagCompound write(NBTTagCompound tag){super.write(tag); // @13..
        tag.putInt("MLRows",items.size()/9); // @13..
        tag.setString("MLData",values.save()); // @..12
        tag.putString("MLData",values.save()); // @13..
        if(machine!=null||!pending.isEmpty())tag.setString("MLMachine",machine==null?pending:machine.save()); // @..12
        if(machine!=null||!pending.isEmpty())tag.putString("MLMachine",machine==null?pending:machine.save()); // @13..
        return ItemStackHelper.saveAllItems(tag,items);
    }
    ScriptVM.Obj view(World w,BlockPos p){
        return values.view(()->w.isBlockLoaded(p,false)&&w.getTileEntity(p)==this,items.size(),
            i->items.get(i).isEmpty()?null:items.get(i).getItem().getRegistryName().toString(),
            i->items.get(i).getCount(),(x,y)->Collections.swap(items,x,y),this::markDirty,unit());
    }
}
