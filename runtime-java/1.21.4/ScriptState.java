package org.modlattice.items;

import java.util.*;
import com.google.gson.*;
import net.minecraft.core.HolderLookup;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.network.chat.Component;
import net.minecraft.server.MinecraftServer;
import net.minecraft.world.level.saveddata.SavedData;
import net.minecraft.world.scores.*;
import net.minecraft.world.scores.criteria.ObjectiveCriteria;
import static org.modlattice.items.ScriptObjects.*;
import static org.modlattice.items.ScriptVM.*;

// One persistent store per world and mod. Never retain a live Entity in SavedData.
final class ScriptState extends SavedData {
    private final JsonObject groups;
    private Runnable flush;
    static ScriptState item(net.minecraft.world.item.ItemStack stack,String ns){
        var type=net.minecraft.core.component.DataComponents.CUSTOM_DATA;
        String key="modlattice:"+ns;
        var tag=stack.getOrDefault(type,net.minecraft.world.item.component.CustomData.EMPTY).copyTag();
        var data=new ScriptState(tag.contains(key)?JsonParser.parseString(tag.getString(key)).getAsJsonObject():new JsonObject());
        data.flush=()->net.minecraft.world.item.component.CustomData.update(type,stack,t->{
            if(data.groups.size()==0)t.remove(key);else t.putString(key,data.groups.toString());
        });
        return data;
    }
    private void changed(){if(flush==null)setDirty();else flush.run();}
    private ScriptState(JsonObject groups){this.groups=groups;}
    static ScriptState open(MinecraftServer server,String ns){
        var factory=new SavedData.Factory<ScriptState>(() -> new ScriptState(new JsonObject()),
            (tag,lookup)->new ScriptState(JsonParser.parseString(new String(tag.getByteArray("properties"),java.nio.charset.StandardCharsets.UTF_8)).getAsJsonObject()),null);
        return server.overworld().getDataStorage().computeIfAbsent(factory,"modlattice_"+ns);
    }
    @Override public CompoundTag save(CompoundTag tag,HolderLookup.Provider lookup){
        tag.putByteArray("properties",groups.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));return tag;
    }
    private JsonObject group(String key){return groups.has(key)?groups.getAsJsonObject(key):new JsonObject();}
    private static JsonElement encode(Object v){
        if(v==null)return JsonNull.INSTANCE;
        if(v instanceof Boolean b)return new JsonPrimitive(b);
        if(v instanceof String s&&s.getBytes(java.nio.charset.StandardCharsets.UTF_8).length<=32767)return new JsonPrimitive(s);
        if(v instanceof Number n&&Double.isFinite(n.doubleValue()))return new JsonPrimitive(n);
        if(v instanceof Obj o&&o.keySet().equals(Set.of("x","y","z"))){
            var p=vector(o);var t=new JsonObject();t.addProperty("x",p.x);t.addProperty("y",p.y);t.addProperty("z",p.z);return t;
        }
        throw new IllegalArgumentException("Expected a dynamic property scalar or vector");
    }
    private static Object decode(JsonElement v){
        if(v==null)return null;
        if(v instanceof JsonObject p)return point(p.get("x").getAsDouble(),p.get("y").getAsDouble(),p.get("z").getAsDouble());
        var x=v.getAsJsonPrimitive();return x.isBoolean()?x.getAsBoolean():x.isNumber()?x.getAsDouble():x.getAsString();
    }
    private Object set(String key,Obj input){
        JsonObject diff=new JsonObject();
        input.forEach((id,v)->{
            if(id.isEmpty()||id.length()>256)throw new IllegalArgumentException("Invalid property ID");
            diff.add(id,encode(v));
        });
        var data=group(key);
        if(flush!=null)data=data.deepCopy();
        if(data.size()+diff.size()>16384)throw limit();
        for(var e:diff.entrySet())if(e.getValue().isJsonNull())data.remove(e.getKey());else data.add(e.getKey(),e.getValue());
        if(flush!=null&&data.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8).length>32767)throw limit();
        if(data.size()==0)groups.remove(key);else groups.add(key,data);
        changed();return null;
    }
    void bind(Obj o,String key){
        o.fn("getDynamicProperty",a->decode(group(key).get(str(a[0]))))
            .fn("getDynamicPropertyIds",a->new ArrayList<>(group(key).keySet()))
            .fn("getDynamicPropertyTotalByteCount",a->group(key).size()==0?0d:(double)group(key).toString().getBytes(java.nio.charset.StandardCharsets.UTF_8).length)
            .fn("setDynamicProperty",a->set(key,new Obj().field(str(a[0]),a.length>1?a[1]:null)))
            .fn("setDynamicProperties",a->set(key,(Obj)a[0]))
            .fn("clearDynamicProperties",a->{if(groups.remove(key)!=null)changed();return null;});
    }
    static class Identity extends Host {
        final ScoreHolder holder;
        Identity(ScoreHolder holder){this.holder=holder;field("displayName",holder.getScoreboardName());}
    }
    static ScoreHolder holder(Object obj){
        if(obj instanceof Identity h)return h.holder;
        if(obj instanceof String s&&!s.isEmpty())return ScoreHolder.forNameOnly(s);
        throw new IllegalArgumentException("Invalid score holder");
    }
    static final class ObjectiveView extends Host {
        final Objective objective;
        ObjectiveView(Scoreboard board,Objective o){
            objective=o;
            field("id",o.getName()).field("displayName",o.getDisplayName().getString())
                .fn("getScore",a->{var score=board.getPlayerScoreInfo(holder(a[0]),o);return score==null?null:(double)score.value();})
                .fn("hasParticipant",a->board.getPlayerScoreInfo(holder(a[0]),o)!=null)
                .fn("removeParticipant",a->{var h=holder(a[0]);if(board.getPlayerScoreInfo(h,o)==null)return false;board.resetSinglePlayerScore(h,o);return true;})
                .fn("setScore",a->{int n=integer(a[1],Integer.MIN_VALUE,Integer.MAX_VALUE);board.getOrCreatePlayerScore(holder(a[0]),o).set(n);return null;})
                .fn("addScore",a->{int n=integer(a[1],Integer.MIN_VALUE,Integer.MAX_VALUE);return (double)board.getOrCreatePlayerScore(holder(a[0]),o).add(n);})
                .fn("getScores",a->board.listPlayerScores(o).stream().map(e->new Obj().field("participant",new Identity(holder(e.owner()))).field("score",(double)e.value())).toList())
                .fn("getParticipants",a->board.listPlayerScores(o).stream().map(e->new Identity(holder(e.owner()))).toList());
        }
        @Override Object read(String k){
            boolean valid=objective.getScoreboard().getObjective(objective.getName())==objective;
            if(k.equals("isValid"))return valid;
            if(!valid)throw new IllegalArgumentException("Objective removed");
            return super.read(k);
        }
    }
    static Obj scoreboard(Scoreboard board){
        return new Host().fn("getObjective",a->{var o=board.getObjective(str(a[0]));return o==null?null:new ObjectiveView(board,o);})
            .fn("getObjectives",a->board.getObjectives().stream().map(o->new ObjectiveView(board,o)).toList())
            .fn("addObjective",a->new ObjectiveView(board,board.addObjective(str(a[0]),ObjectiveCriteria.DUMMY,
                Component.literal(str(a.length>1?a[1]:a[0])),ObjectiveCriteria.RenderType.INTEGER,false,null)))
            .fn("removeObjective",a->{var o=a[0] instanceof ObjectiveView v?v.objective:board.getObjective(str(a[0]));
                if(o==null||board.getObjective(o.getName())!=o)return false;board.removeObjective(o);return true;});
    }
}
