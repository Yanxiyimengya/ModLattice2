package org.modlattice.items;

import com.google.gson.*;
import com.google.gson.stream.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import static org.modlattice.items.ScriptVM.*;

// This is the same bounded data protocol on both sides of the connection.
// The receiving endpoint relies on its own declarations and validates again.
final class ScriptProtocol {
    record Packet(String owner,String id,int version,String body){}
    record Channel(String owner,String id){}
    record Schema(int version,String direction,Map<String,String> fields){
        boolean permits(boolean toServer){
            return direction.equals("both")||direction.equals(toServer?"clientToServer":"serverToClient");
        }
        boolean accepts(Obj data){
            if(!(data instanceof ScriptValues.Record)||data.size()!=fields.size())return false;
            for(var entry:fields.entrySet()){
                Object v=data.get(entry.getKey());
                boolean valid=switch(entry.getValue()){
                    case "boolean"->v instanceof Boolean;
                    case "integer"->v instanceof Number n&&n.doubleValue()==n.intValue();
                    case "number"->v instanceof Number n&&Double.isFinite(n.doubleValue());
                    case "string"->v instanceof String s&&s.length()<=1024;
                    default->false;
                };
                if(!valid)return false;
            }
            return true;
        }
    }
    private final Map<Channel,Schema> schemas=new HashMap<>();
    ScriptProtocol(Map<String,JsonObject> sources){
        sources.forEach((ns,root)->{
            if(!root.has("scripts"))return;
            for(var row:root.getAsJsonArray("scripts")){
                var module=row.getAsJsonObject();
                if(!module.has("messages"))continue;
                for(var def:module.getAsJsonArray("messages")){
                    var spec=def.getAsJsonObject();
                    Map<String,String> fields=new LinkedHashMap<>();
                    spec.getAsJsonObject("fields").entrySet().forEach(e->fields.put(e.getKey(),e.getValue().getAsString()));
                    schemas.put(new Channel(ns,spec.get("id").getAsString()),new Schema(
                        spec.get("version").getAsInt(),spec.get("direction").getAsString(),fields));
                }
            }
        });
    }
    // Windows are local to one connection, shared by all of its channels.
    static final class Window {
        private final ArrayDeque<Integer> stamps=new ArrayDeque<>();
        boolean take(int tick){
            while(!stamps.isEmpty()&&tick-stamps.peek()>=20)stamps.remove();
            if(stamps.size()>=16)return false;
            stamps.add(tick);
            return true;
        }
    }
    private static boolean fits(String text){return text.length()<=4096&&text.getBytes(StandardCharsets.UTF_8).length<=4096;}
    Packet encode(String owner,Object id,Object value,boolean toServer){
        if(!(id instanceof String name)||!(value instanceof Obj data))return null;
        var schema=schemas.get(new Channel(owner,name));
        if(schema==null||!schema.permits(toServer)||!schema.accepts(data))return null;
        var json=new JsonObject();
        for(var entry:data.entrySet()){
            var key=entry.getKey();
            var v=entry.getValue();
            if(v instanceof Number n)json.addProperty(key,n);
            else if(v instanceof Boolean b)json.addProperty(key,b);
            else json.addProperty(key,(String)v);
        }
        String body=json.toString();
        charge(512+body.length());
        return fits(body)?new Packet(owner,name,schema.version,body):null;
    }
    Obj decode(Packet wire,boolean toServer){
        var schema=schemas.get(new Channel(wire.owner,wire.id));
        if(schema==null||schema.version!=wire.version||!schema.permits(toServer)||!fits(wire.body))return null;
        var data=new ScriptValues.Record();
        try(var r=new JsonReader(new StringReader(wire.body))){
            r.setStrictness(Strictness.STRICT);
            r.beginObject();
            while(r.hasNext()){
                var key=r.nextName();
                if(!schema.fields.containsKey(key)||data.containsKey(key))return null;
                Object value=switch(r.peek()){
                    case BOOLEAN->r.nextBoolean();
                    case NUMBER->r.nextDouble();
                    case STRING->r.nextString();
                    default->null;
                };
                if(value==null)return null;
                data.put(key,value);
            }
            r.endObject();
            if(r.peek()!=JsonToken.END_DOCUMENT||!schema.accepts(data))return null;
        }catch(IOException|RuntimeException e){return null;}
        return data;
    }
    static Obj event(Packet wire,Obj data){
        var copy=new ScriptValues.Record();
        copy.putAll(data);
        return new Host().field("id",wire.id).field("version",(double)wire.version).field("data",copy);
    }
}
