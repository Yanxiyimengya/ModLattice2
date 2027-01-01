package org.modlattice.items;

import java.util.*;
import net.minecraft.core.component.DataComponents;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.network.chat.Component;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.component.ItemLore;
import net.minecraft.server.level.ServerPlayer;
import static org.modlattice.items.ScriptObjects.*;
import static org.modlattice.items.ScriptVM.*;

final class ScriptInventory extends Host {
    static final class Stack extends Host {
        final ItemStack item;
        boolean dynamic;
        Stack(ItemStack source){
            item=source.copy();
            String type=BuiltInRegistries.ITEM.getKey(item.getItem()).toString();
            field("typeId",type).field("type",new Host().field("id",type))
                .field("maxAmount",(double)item.getMaxStackSize())
                .fn("clone",a->stack(item)).fn("isStackableWith",a->same(item,((Stack)a[0]).item))
                .fn("matches",a->type.equals(id(a[0]).toString())&&(a.length<2||num(a[1])==0))
                .fn("getTags",a->item.getTags().map(t->t.location().toString()).toList())
                .fn("hasTag",a->item.getTags().anyMatch(t->t.location().equals(id(a[0]))))
                .fn("getLore",a->item.getOrDefault(DataComponents.LORE,ItemLore.EMPTY).lines().stream().map(Component::getString).toList())
                .fn("setLore",a->{
                    if(a.length==0||a[0]==null)item.remove(DataComponents.LORE);
                    else {
                        var lines=(List<?>)a[0];
                        if(lines.size()>20)throw new IllegalArgumentException("Too many lore lines");
                        item.set(DataComponents.LORE,new ItemLore(lines.stream().map(s->text(s)).toList()));
                    }
                    return null;
                });
        }
        @Override Object read(String k){
            if(!dynamic&&k.contains("DynamicPropert")){
                ScriptState.item(item,Objects.requireNonNull(active.get()).namespace).bind(this,"item");dynamic=true;
            }
            return switch(k){
                case "amount"->(double)item.getCount();
                case "nameTag"->item.has(DataComponents.CUSTOM_NAME)?item.get(DataComponents.CUSTOM_NAME).getString():null;
                case "isStackable"->item.isStackable();
                default->super.read(k);
            };
        }
        @Override void write(String k,Object v){
            switch(k){
                case "amount"->item.setCount(Math.min(integer(v,1,255),item.getMaxStackSize()));
                case "nameTag"->{if(v==null||"".equals(v))item.remove(DataComponents.CUSTOM_NAME);else item.set(DataComponents.CUSTOM_NAME,text(v));}
                default->super.write(k,v);
            }
        }
        ItemStack copy(){return item.copy();}
    }
    static Stack stack(ItemStack s){return s.isEmpty()?null:new Stack(s);}
    static ItemStack unwrap(Object[] a,int i){return a.length<=i||a[i]==null?ItemStack.EMPTY:((Stack)a[i]).copy();}
    static boolean same(ItemStack a,ItemStack b){return ItemStack.isSameItemSameComponents(a,b);}
    final ServerPlayer player;
    static int slot(Object value){return integer(value,0,35);}
    ItemStack at(int slot){return player.getInventory().getItem(slot);}
    void putSlot(int slot,ItemStack item){player.getInventory().setItem(slot,item);}
    void sync(){player.getInventory().setChanged();player.containerMenu.broadcastChanges();}
    Object find(ItemStack test,boolean reverse){
        for(int i=0;i<36;i++){
            int j=reverse?35-i:i;
            if(test==null?!at(j).isEmpty():test.isEmpty()?at(j).isEmpty():same(at(j),test))return (double)j;
        }
        return null;
    }
    Stack add(ItemStack left,int skip){
        for(int pass=0;pass<2&&!left.isEmpty();pass++)for(int i=0;i<36&&!left.isEmpty();i++){
            if(i==skip)continue;
            var old=at(i);
            if(pass==0&&!old.isEmpty()&&same(old,left)){
                int count=Math.min(left.getCount(),old.getMaxStackSize()-old.getCount());
                if(count>0){old.grow(count);left.shrink(count);}
            }else if(pass==1&&old.isEmpty())putSlot(i,left.split(left.getMaxStackSize()));
        }
        sync();return stack(left);
    }
    final class Slot extends Host {
        final int index;
        Slot(int i){
            index=i;
            fn("hasItem",a->!at(i).isEmpty()).fn("getItem",a->stack(at(i)))
                .fn("setItem",a->{putSlot(i,unwrap(a,0));sync();return null;})
                .fn("getLore",a->((Fn)current().read("getLore")).call())
                .fn("setLore",a->{mutable();var s=current();((Fn)s.read("setLore")).call(a);putSlot(index,s.copy());sync();return null;});
        }
        Stack current(){
            var s=stack(at(index));if(s==null)throw new IllegalStateException("Empty slot");return s;
        }
        @Override Object read(String k){
            if(k.equals("isValid"))return !player.isRemoved();
            if(player.isRemoved())throw new IllegalStateException("Invalid inventory");
            return containsKey(k)?super.read(k):current().read(k);
        }
        @Override void write(String k,Object v){
            mutable();var s=current();s.write(k,v);putSlot(index,s.copy());sync();
        }
    }
    ScriptInventory(ServerPlayer p){
        player=p;
        field("size",36d).fn("getSlot",a->new Slot(slot(a[0])))
            .fn("getItem",a->stack(at(slot(a[0]))))
            .fn("setItem",a->{putSlot(slot(a[0]),unwrap(a,1));sync();return null;})
            .fn("addItem",a->add(unwrap(a,0),-1))
            .fn("clearAll",a->{for(int i=0;i<36;i++)putSlot(i,ItemStack.EMPTY);sync();return null;})
            .fn("firstEmptySlot",a->find(ItemStack.EMPTY,false)).fn("firstItem",a->find(null,false))
            .fn("find",a->find(((Stack)a[0]).item,false)).fn("findLast",a->find(((Stack)a[0]).item,true))
            .fn("contains",a->find(((Stack)a[0]).item,false)!=null)
            .fn("swapItems",a->{
                int x=slot(a[0]),y=slot(a[1]);var to=(ScriptInventory)a[2];
                var tmp=at(x);putSlot(x,to.at(y));to.putSlot(y,tmp);sync();to.sync();return null;
            }).fn("moveItem",a->{
                int x=slot(a[0]),y=slot(a[1]);var to=(ScriptInventory)a[2];
                if(!to.at(y).isEmpty())throw new IllegalArgumentException("Target slot occupied");
                to.putSlot(y,at(x));putSlot(x,ItemStack.EMPTY);sync();to.sync();return null;
            }).fn("transferItem",a->{
                int x=slot(a[0]);var to=(ScriptInventory)a[1];
                ItemStack copy=at(x).copy();var rest=to.add(copy,to.player==player?x:-1);
                putSlot(x,copy);sync();return rest;
            });
    }
    @Override Object read(String k){
        if(k.equals("isValid"))return !player.isRemoved();
        if(player.isRemoved())throw new IllegalStateException("Invalid inventory");
        if(!k.equals("emptySlotsCount"))return super.read(k);
        double n=0;for(int i=0;i<36;i++)if(at(i).isEmpty())n++;return n;
    }
}
