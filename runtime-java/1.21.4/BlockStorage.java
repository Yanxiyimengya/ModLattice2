package org.modlattice.items;

import com.google.gson.*;
import java.nio.charset.StandardCharsets;
import java.util.function.*;
import static org.modlattice.items.ScriptVM.*;

// The same script contract is bound to both generations of Java inventories.
// Never serialize or reconstruct the contents of a slot in the bridge.
final class BlockStorage {
    private JsonObject data=new JsonObject();
    String save(){return data.toString();}
    void load(String json){
        data=json.isEmpty()?new JsonObject():new Gson().fromJson(json,JsonObject.class);
    }
    static Host api(){
        Host api=new Host();
        api.fn("get",a->((Obj)a[0]).read("#storage"));
        return api;
    }
    private static String key(Object v){
        if(!(v instanceof String)||!v.toString().matches("[A-Za-z0-9_:.\\-]{1,64}"))throw new IllegalArgumentException("storage key");
        return (String)v;
    }
    private static int slot(Object value,int size){
        double n=num(value);
        if(n<0||n>=size||n!=(int)n)throw new IllegalArgumentException("storage slot");
        return (int)n;
    }
    Obj view(BooleanSupplier valid,int size,IntFunction<String> id,IntUnaryOperator count,
             BiConsumer<Integer,Integer> swap,Runnable changed,Machine machine){
        Runnable check=()->{if(!valid.getAsBoolean())throw new IllegalStateException("Detached block entity");};
        return new Host().field("size",(double)size)
            .field("machine",machine==null?null:machine.view(check,changed))
            .fn("getData",a->{
                check.run();
                JsonElement element=data.get(key(a[0]));
                if(element==null)return null;
                JsonPrimitive p=element.getAsJsonPrimitive();
                if(p.isString())return p.getAsString();
                if(p.isBoolean())return p.getAsBoolean();
                return p.getAsDouble();
            })
            .fn("setData",a->{
                mutable();check.run();
                String k=key(a[0]);Object v=a.length>1?a[1]:null;
                JsonElement old=data.get(k);
                if(v==null)data.remove(k);
                else if(v instanceof String)data.addProperty(k,(String)v);
                else if(v instanceof Boolean)data.addProperty(k,(Boolean)v);
                else if(v instanceof Number&&Double.isFinite(num(v)))data.addProperty(k,(Number)v);
                else throw new IllegalArgumentException("storage value");
                if(save().getBytes(StandardCharsets.UTF_8).length>8192){
                    if(old==null)data.remove(k);else data.add(k,old);
                    throw new IllegalArgumentException("storage capacity");
                }
                changed.run();return null;
            })
            .fn("itemId",a->{check.run();return id.apply(slot(a[0],size));})
            .fn("itemCount",a->{check.run();return (double)count.applyAsInt(slot(a[0],size));})
            .fn("swapSlots",a->{
                mutable();check.run();
                int x=slot(a[0],size),y=slot(a[1],size);
                if(machine!=null&&x!=y)throw new IllegalStateException("Machine slots have fixed roles");
                if(x!=y){swap.accept(x,y);changed.run();}
                return null;
            });
    }
}
