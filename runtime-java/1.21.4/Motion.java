package org.modlattice.items;

import com.google.gson.*;
import java.util.*;

/** Immutable exported graph, shared across entities. Each instance owns its clocks and pose. */
final class Motion {
    record Program(int initial, State[] states, Clip[] clips) {}
    record State(String name, Edge[] transitions, Layer[] layers, Variable[] vars,
                 double duration, double[][] points, boolean shortest) {}
    record Edge(int to, Object[] expr) {}
    record Layer(int clip, Object[] expr) {}
    record Variable(String key, Object[] expr, double[][] points) {}
    record Clip(String name, double length, boolean loop, boolean hold, double rate, Object[] weight, Track[] tracks) {}
    record Track(int offset, Key[] keys) {}
    record Key(double time, Object[][] pre, Object[][] post, boolean smooth, boolean split) {}
    static Program parse(JsonObject json) {return new Gson().fromJson(json,Program.class);}

    final Program program;
    final double[] pose;
    private final double[] stack=new double[260];
    final Map<String,Double> values=new HashMap<>();
    private int state;
    private double elapsed,previous=-1;
    private State fading;
    private double[] prior;
    Motion(Program p,int bones){
        program=p;
        state=p.initial;
        pose=new double[bones*9];
    }
    String stateName(){return program.states[state].name;}
    void set(String name,double value){values.put("query."+name,value);}
    void set(String name,boolean value){set(name,value?1:0);}
    private double eval(Object[] code){
        int n=0;
        for(Object token:code){
            if(token instanceof Number num){stack[n++]=num.doubleValue();continue;}
            String op=(String)token;
            if(op.startsWith("query.")||op.startsWith("variable.")){
                stack[n++]=values.getOrDefault(op,0d);
                continue;
            }
            double c=stack[--n];
            double r=switch(op){
                case "neg" -> -c; case "!" -> c==0?1:0;
                case "abs" -> Math.abs(c); case "sqrt" -> Math.sqrt(c);
                case "sin" -> Math.sin(Math.toRadians(c)); case "cos" -> Math.cos(Math.toRadians(c));
                case "asin" -> Math.toDegrees(Math.asin(c)); case "acos" -> Math.toDegrees(Math.acos(c));
                case "atan" -> Math.toDegrees(Math.atan(c)); case "ceil" -> Math.ceil(c);
                case "floor" -> Math.floor(c); case "ln" -> Math.log(c); case "exp" -> Math.exp(c);
                default -> {
                    double b=stack[--n];
                    yield switch(op){
                        case "+" -> b+c; case "-" -> b-c; case "*" -> b*c; case "/" -> b/c;
                        case "mod" -> b%c; case "min" -> Math.min(b,c); case "max" -> Math.max(b,c);
                        case "pow" -> Math.pow(b,c); case "atan2" -> Math.toDegrees(Math.atan2(b,c));
                        case ">" -> b>c?1:0; case "<" -> b<c?1:0; case ">=" -> b>=c?1:0; case "<=" -> b<=c?1:0;
                        case "==" -> b==c?1:0; case "!=" -> b!=c?1:0;
                        case "||" -> b!=0||c!=0?1:0; case "&&" -> b!=0&&c!=0?1:0;
                        case "?:" -> stack[--n]!=0?b:c;
                        case "clamp" -> Math.max(b,Math.min(c,stack[--n]));
                        case "lerp" -> {double a=stack[--n];yield a+(b-a)*c;}
                        default -> throw new IllegalArgumentException("Unknown Molang operation "+op);
                    };
                }
            };
            stack[n++]=Double.isFinite(r)?r:0;
        }
        return stack[0];
    }
    private static double remap(double[][] points,double v){
        if(points==null)return v;
        if(v<=points[0][0])return points[0][1];
        for(int i=1;i<points.length;i++)if(v<=points[i][0]){
            var a=points[i-1];var b=points[i];
            return a[1]+(b[1]-a[1])*(v-a[0])/(b[0]-a[0]);
        }
        return points[points.length-1][1];
    }
    private void apply(Track track,double time,double weight){
        var keys=track.keys;
        int lo=0,hi=keys.length;
        while(lo<hi){int mid=(lo+hi)>>>1;if(keys[mid].time<=time)lo=mid+1;else hi=mid;}
        Key left=keys[Math.max(0,lo-1)],right=keys[Math.min(lo,keys.length-1)];
        double t=left==right?0:(time-left.time)/(right.time-left.time);
        set("key_frame_lerp_time",t);
        for(int axis=0;axis<3;axis++){
            double b=eval((lo==0&&left.pre!=null?left.pre:left.post)[axis]),v=b;
            if(t>0){
                double c=eval((right.pre!=null?right.pre:right.post)[axis]);
                if(left.smooth||right.smooth){
                    double a=lo>1&&!left.split?eval(keys[lo-2].post[axis]):b;
                    Key next=lo+1<keys.length?keys[lo+1]:null;
                    double d=next!=null&&!right.split?eval((next.pre!=null?next.pre:next.post)[axis]):c;
                    v=b+.5*t*(c-a+t*(2*a-5*b+4*c-d+t*(3*(b-c)+d-a)));
                }else v=b+(c-b)*t;
            }
            int i=track.offset+axis;
            if(i%9>=6)pose[i]*=1+weight*(v-1);
            else pose[i]+=weight*v;
        }
    }
    private void sample(){
        State s=program.states[state];
        set("state_time",elapsed);
        set("anim_time",elapsed);
        set("key_frame_lerp_time",0);
        int finished=0;
        for(Layer l:s.layers){
            Clip clip=program.clips[l.clip];
            if(elapsed*clip.rate>=clip.length)finished++;
        }
        set("all_animations_finished",finished>0&&finished==s.layers.length);
        set("any_animation_finished",finished>0);
        for(Variable var:s.vars)values.put(var.key,remap(var.points,eval(var.expr)));
        for(int i=0;i<pose.length;i++)pose[i]=i%9>=6?1:0;
        for(Layer l:s.layers){
            Clip clip=program.clips[l.clip];
            double time=elapsed*clip.rate;
            if(clip.loop)time%=clip.length;
            else if(time>clip.length&&!clip.hold)continue;
            time=Math.min(time,clip.length);
            set("anim_time",time);
            set("key_frame_lerp_time",0);
            double w=eval(l.expr)*eval(clip.weight);
            if(w!=0)for(Track track:clip.tracks)apply(track,time,w);
        }
        set("anim_time",elapsed);
        set("key_frame_lerp_time",0);
        if(fading!=null&&elapsed<fading.duration){
            double t=fading.points==null?elapsed/fading.duration:remap(fading.points,elapsed);
            for(int i=0;i<pose.length;i++){
                double delta=pose[i]-prior[i];
                if(fading.shortest&&i%9>=3&&i%9<6)delta-=360*Math.round(delta/360);
                pose[i]=prior[i]+delta*t;
            }
        }else {fading=null;prior=null;}
        for(int i=0;i<pose.length;i++)if(!Double.isFinite(pose[i])||Math.abs(pose[i])>1e7)pose[i]=i%9>=6?1:0;
    }
    // A second render pass or a server time correction must not restart a live clip.
    void advance(double age){
        if(previous<0)update(0);
        if(age>previous)update(age);
    }
    void update(double age){
        if(age==previous)return;
        if(age<previous){state=program.initial;elapsed=0;prior=null;fading=null;previous=-1;}
        double delta=previous<0?0:age-previous;
        elapsed+=delta;previous=age;
        set("life_time",age);set("delta_time",delta);
        sample();
        State current=program.states[state];
        for(Edge edge:current.transitions)if(eval(edge.expr)!=0){
            fading=current.duration>0?current:null;
            prior=fading==null?null:pose.clone();
            for(Variable v:current.vars)values.remove(v.key);
            state=edge.to;elapsed=0;
            sample();
            break;
        }
    }
}
