package org.modlattice.items;

import com.google.gson.*;
import java.util.*;
import java.util.function.BiConsumer;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.network.FriendlyByteBuf;
import net.minecraft.network.codec.StreamCodec;
import net.minecraft.network.protocol.common.custom.CustomPacketPayload;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.server.MinecraftServer;
import static org.modlattice.items.ScriptVM.*;
import static org.modlattice.items.ScriptObjects.*;

// Only the server owns a form schema. A reply contains its nonce and selected
// values, never a module name, resource path, callback or executable code.
final class ScriptForms {
    record Wire(String nonce,String body) implements CustomPacketPayload {
        static final Type<Wire> TYPE=new Type<>(ResourceLocation.parse("modlattice_items:forms"));
        static final StreamCodec<FriendlyByteBuf,Wire> CODEC=StreamCodec.of(
            (b,v)->{b.writeUtf(v.nonce,36);b.writeUtf(v.body,16000);},b->new Wire(b.readUtf(36),b.readUtf(16000)));
        @Override public Type<Wire> type(){return TYPE;}
    }
    static BiConsumer<ServerPlayer,Wire> send;
    record Pending(UUID id,String nonce,JsonObject schema,ScriptAsync.Promise promise,long expires){}
    static final Map<UUID,Pending> pending=new HashMap<>();
    static void install(ScriptVM vm){
        vm.globals.field("FormCancelationReason",new Host().field("UserBusy","UserBusy").field("UserClosed","UserClosed"));
        for(String type:List.of("Action","Modal","Message"))vm.globals.fn(type+"FormData",a->new Form(vm,type));
    }
    static String string(Object value,int max){
        if(!(value instanceof String s)||s.length()>max)throw new IllegalArgumentException("Invalid form text (max "+max+")");
        return s;
    }
    static final class Form extends Host {
        final JsonObject schema=new JsonObject();
        final JsonArray rows=new JsonArray();
        final ScriptVM vm;
        Form(ScriptVM vm,String type){
            this.vm=vm;
            schema.addProperty("type",type);schema.add("rows",rows);
            for(String key:List.of("title","body","submitButton","button1","button2"))
                fn(key,a->{schema.addProperty(key,string(a[0],key.equals("body")?2048:240));return this;});
            for(String key:List.of("button","divider","header","label","textField","toggle","dropdown","slider"))
                fn(key,a->row(key,a));
            fn("show",a->show((ServerPlayer)((ScriptObjects.Actor)a[0]).actor));
        }
        Form row(String type,Object[] a){
            if(rows.size()>=64)throw new IllegalArgumentException("Too many controls");
            var row=new JsonObject();row.addProperty("kind",type);
            row.addProperty("label",type.equals("divider")?"":string(a[0],512));
            Obj opt=new Obj();
            switch(type){
                case "button"->{if(a.length>1&&a[1]!=null)row.addProperty("icon",string(a[1],256));}
                case "textField"->{
                    opt=options(a,2);check(opt,"defaultValue","tooltip");
                    row.addProperty("hint",string(a[1],240));row.addProperty("value",string(opt.getOrDefault("defaultValue",""),512));
                }
                case "toggle"->{
                    opt=options(a,1);check(opt,"defaultValue","tooltip");
                    if(!(opt.getOrDefault("defaultValue",false) instanceof Boolean flag))throw new IllegalArgumentException("toggle default");
                    row.addProperty("value",flag);
                }
                case "dropdown"->{
                    opt=options(a,2);check(opt,"defaultValueIndex","tooltip");
                    var items=(List<?>)a[1];if(items.isEmpty()||items.size()>128)throw new IllegalArgumentException("Invalid dropdown length");
                    var choices=new JsonArray();for(Object item:items)choices.add(string(item,240));row.add("choices",choices);
                    row.addProperty("value",integer(opt.getOrDefault("defaultValueIndex",0),0,items.size()-1));
                }
                case "slider"->{
                    opt=options(a,3);check(opt,"valueStep","defaultValue","tooltip");
                    double min=finite(a[1]),max=finite(a[2]),step=finite(opt.getOrDefault("valueStep",1));
                    double v=finite(opt.getOrDefault("defaultValue",min));
                    if(min>=max||step<=0||v<min||v>max)throw new IllegalArgumentException("Invalid slider bounds");
                    row.addProperty("min",min);row.addProperty("max",max);row.addProperty("step",step);row.addProperty("value",v);
                }
            }
            if(opt.containsKey("tooltip"))row.addProperty("tooltip",string(opt.get("tooltip"),512));
            rows.add(row);return this;
        }
        ScriptAsync.Promise show(ServerPlayer p){
            var promise=vm.async.new Promise();
            var key=p.getUUID();
            if(p.hasDisconnected()){promise.finish("PlayerQuit",true);return promise;}
            if(pending.containsKey(key)){promise.finish(cancel("UserBusy"),false);return promise;}
            var copy=schema.deepCopy();
            if(copy.get("type").getAsString().equals("Message")){
                for(String k:List.of("button1","button2")){
                    var item=new JsonObject();item.addProperty("kind","button");item.addProperty("label",copy.has(k)?copy.get(k).getAsString():k);
                    copy.getAsJsonArray("rows").add(item);
                }
            }
            String body=copy.toString();
            if(body.length()>16000||send==null){promise.finish("Form unavailable or too large",true);return promise;}
            String nonce=UUID.randomUUID().toString();
            var ticket=new Pending(key,nonce,copy,promise,p.serverLevel().getServer().getTickCount()+6000L);
            pending.put(key,ticket);
            try{send.accept(p,new Wire(nonce,body));}
            catch(RuntimeException ex){pending.remove(key,ticket);promise.finish("Form delivery failed",true);}
            return promise;
        }
    }
    static Obj cancel(String reason){
        return new Host().field("canceled",true).field("cancelationReason",reason).field("selection",null).field("formValues",null);
    }
    static Obj validate(JsonObject schema,String body){
        if(body.equals("UserBusy")||body.equals("UserClosed"))return cancel(body);
        var rows=schema.getAsJsonArray("rows");
        var result=new Host().field("canceled",false).field("cancelationReason",null);
        if(!schema.get("type").getAsString().equals("Modal")){
            int selected=Integer.parseInt(body),buttons=0;
            for(var row:rows)if(row.getAsJsonObject().get("kind").getAsString().equals("button"))buttons++;
            return result.field("selection",(double)integer(selected,0,buttons-1));
        }
        var values=JsonParser.parseString(body).getAsJsonArray();
        if(values.size()!=rows.size())throw new IllegalArgumentException();
        var output=new Arr();
        for(int i=0;i<rows.size();i++){
            var row=rows.get(i).getAsJsonObject();var value=values.get(i);
            String kind=row.get("kind").getAsString();
            if(!row.has("value")){if(!value.isJsonNull())throw new IllegalArgumentException();output.add(null);continue;}
            var v=value.getAsJsonPrimitive();
            switch(kind){
                case "textField"->{if(!v.isString())throw new IllegalArgumentException();output.add(string(v.getAsString(),512));}
                case "toggle"->{if(!v.isBoolean())throw new IllegalArgumentException();output.add(v.getAsBoolean());}
                case "dropdown"->{if(!v.isNumber())throw new IllegalArgumentException();output.add((double)integer(v.getAsDouble(),0,row.getAsJsonArray("choices").size()-1));}
                case "slider"->{
                    if(!v.isNumber())throw new IllegalArgumentException();
                    double x=v.getAsDouble(),lo=row.get("min").getAsDouble(),hi=row.get("max").getAsDouble(),step=row.get("step").getAsDouble();
                    if(!(x>=lo&&x<=hi))throw new IllegalArgumentException();
                    output.add(Math.min(hi,lo+Math.round((x-lo)/step)*step));
                }
                default->throw new IllegalArgumentException();
            }
        }
        return result.field("formValues",output);
    }
    static void receive(ServerPlayer p,Wire reply){
        var request=pending.get(p.getUUID());
        if(request==null||!request.nonce.equals(reply.nonce))return;
        pending.remove(request.id);
        try{request.promise.finish(validate(request.schema,reply.body),false);}
        catch(RuntimeException e){request.promise.finish("MalformedResponse",true);}
    }
    static void sweep(MinecraftServer s){
        if(pending.isEmpty())return;
        pending.values().removeIf(q->{
            if(s.getPlayerList().getPlayer(q.id)==null){q.promise.finish("PlayerQuit",true);return true;}
            if(s.getTickCount()>=q.expires){q.promise.finish(cancel("UserClosed"),false);return true;}
            return false;
        });
    }
}
