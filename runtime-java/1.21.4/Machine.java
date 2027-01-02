package org.modlattice.items;

import com.google.gson.*;
import java.util.*;
import java.util.function.*;
import static org.modlattice.items.ScriptVM.*;

// Loader-neutral server state. Item stacks never leave the native inventory.
final class Machine {
    static final class Recipe {
        final String input,output,signature;
        final int take,give,steps,cost;
        Recipe(JsonObject r){
            input=r.get("input").getAsString();output=r.get("output").getAsString();
            take=r.get("take").getAsInt();give=r.get("give").getAsInt();
            steps=r.get("steps").getAsInt();cost=r.get("cost").getAsInt();
            signature=input+"|"+take+"|"+output+"|"+give+"|"+steps+"|"+cost;
        }
    }
    static final class Plan {
        final int interval,capacity,generation,input,output,progress,energy;
        final String title;
        final Map<String,Recipe> recipes=new HashMap<>();
        Plan(JsonObject config){
            interval=config.get("interval").getAsInt();
            capacity=config.get("capacity").getAsInt();
            generation=config.get("generation").getAsInt();
            title=config.get("title").getAsString();
            JsonObject grid=config.getAsJsonObject("layout");
            input=grid.get("input").getAsInt();output=grid.get("output").getAsInt();
            progress=grid.get("progress").getAsInt();energy=grid.get("energy").getAsInt();
            for(JsonElement e:config.getAsJsonArray("recipes")){
                Recipe r=new Recipe(e.getAsJsonObject());
                recipes.put(r.input,r);
            }
        }
        static Plan from(JsonObject box){return box!=null&&box.has("machine")?new Plan(box.getAsJsonObject("machine")):null;}
    }
    interface Port {
        String inputId();
        int inputCount();
        boolean fits(Recipe r);
        void process(Recipe r);
        void dirty();
    }
    final Plan plan;
    private int delay,energy,progress;
    private Recipe active;
    private String state="idle";
    private boolean enabled=true;
    Machine(Plan plan){this.plan=plan;}
    String save(){
        JsonObject o=new JsonObject();
        o.addProperty("energy",energy);o.addProperty("enabled",enabled);
        o.addProperty("progress",progress);o.addProperty("delay",delay);
        if(active!=null)o.addProperty("recipe",active.signature);
        return o.toString();
    }
    void load(String raw){
        if(raw.isEmpty())return;
        JsonObject o=new Gson().fromJson(raw,JsonObject.class);
        energy=Math.max(0,Math.min(plan.capacity,o.get("energy").getAsInt()));
        enabled=o.get("enabled").getAsBoolean();
        delay=Math.max(0,Math.min(plan.interval-1,o.get("delay").getAsInt()));
        active=null;progress=0;state=enabled?"idle":"paused";
        if(o.has("recipe"))for(Recipe r:plan.recipes.values())if(r.signature.equals(o.get("recipe").getAsString())){
            active=r;progress=Math.max(0,Math.min(r.steps-1,o.get("progress").getAsInt()));break;
        }
    }
    void tick(Port port){
        if(!enabled)return;
        if(++delay<plan.interval)return;
        delay=0;
        Recipe next=plan.recipes.get(port.inputId());
        if(next!=null&&port.inputCount()<next.take)next=null;
        int old=energy;
        energy=Math.min(plan.capacity,energy+plan.generation);
        boolean changed=active!=next||old!=energy;
        if(active!=next){active=next;progress=0;}
        if(next==null)state="idle";
        else if(!port.fits(next))state="blocked";
        else if(energy<next.cost)state="starved";
        else{
            state="working";
            if(progress+1==next.steps){
                port.process(next);
                progress=0;active=null;state="idle";
            }else progress++;
            energy-=next.cost;changed=true;
        }
        if(changed)port.dirty();
    }
    int duration(){return active==null?0:active.steps;}
    int level(boolean power){return power?energy:progress;}
    int max(boolean power){return power?plan.capacity:duration();}
    int gauge(boolean power){return Math.max(1,(int)(level(power)*64L/Math.max(1,max(power))));}
    String label(boolean power){
        int value=level(power),limit=max(power),bars=limit==0?0:(int)(value*12L/limit);
        return (power?"§e":"§b")+ "||||||||||||".substring(0,bars)+"§8"+"||||||||||||".substring(bars)
            +" §f"+value+"/"+limit+(power?"":"  "+state);
    }
    Obj view(Runnable check,Runnable changed){
        return new Host(){
            @Override Object read(String k){
                check.run();
                switch(k){
                    case "energy":return (double)energy;
                    case "capacity":return (double)plan.capacity;
                    case "inputSlot":return (double)plan.input;
                    case "outputSlot":return (double)plan.output;
                    case "progress":return (double)progress;
                    case "duration":return (double)duration();
                    case "enabled":return enabled;
                    case "state":return state;
                    default:return super.read(k);
                }
            }
        }.fn("addEnergy",a->{
            mutable();check.run();
            double amount=num(a[0]);
            if(!(a[0] instanceof Number)||amount<0||amount!=(int)amount)throw new IllegalArgumentException("machine energy");
            int accepted=Math.min(plan.capacity-energy,(int)amount);
            energy+=accepted;if(accepted>0)changed.run();return (double)accepted;
        }).fn("setEnabled",a->{
            mutable();check.run();
            if(!(a[0] instanceof Boolean))throw new IllegalArgumentException("machine enabled");
            enabled=(Boolean)a[0];state=enabled?"idle":"paused";changed.run();return null;
        });
    }
}
