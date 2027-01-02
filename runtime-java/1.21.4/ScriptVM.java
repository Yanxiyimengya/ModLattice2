package org.modlattice.items;

import com.google.gson.*;
import java.util.*;
import java.util.function.*;

// Only explicit capabilities enter the script heap. No reflection or host class lookup.
final class ScriptVM {
    // Java null represents undefined. An explicit JS null must not trigger a parameter default.
    static final Object JS_NULL=new Object();
    static boolean nullish(Object x){return x==null||x==JS_NULL;}
    interface Fn { Object call(Object... args); }
    static class Obj extends LinkedHashMap<String,Object> {
        Obj field(String key,Object value){put(key,value);return this;}
        Obj fn(String key,Fn f){return field(key,f);}
        Object read(String key){return get(key);}
        void write(String key,Object value){if(size()>=16384&&!containsKey(key))throw limit();put(key,value);}
    }
    // Callbacks are dispatched on the logical server thread. Imported functions
    // and nested dispatch share this guard, including captured bound methods.
    static int restricted;
    static void mutable(){if(restricted!=0)throw new IllegalStateException("Use system.run to mutate the world after a before-event");}
    static final Set<String> mutations=Set.of(("setDynamicProperty setDynamicProperties clearDynamicProperties tame addRider ejectRider ejectRiders shoot show setDifficulty setAbsoluteTime setWeather setWaterlogged lookAt applyKnockback setTimeOfDay setDefaultSpawnLocation sendMessage "+
        "spawnEntity spawnItem spawnXp spawnParticle playSound setBlockType setBlockPermutation setType setPermutation "+
        "addTag removeTag remove kill applyDamage teleport tryTeleport setRotation addEffect removeEffect setOnFire extinguishFire applyImpulse clearVelocity "+
        "addExperience addLevels resetLevel setGameMode setActionBar setTitle updateSubtitle setEquipment setCurrentValue resetToMaxValue resetToMinValue resetToDefaultValue "+
        "setItem addItem clearAll swapItems moveItem transferItem addObjective removeObjective setScore addScore removeParticipant").split(" "));
    static final ThreadLocal<ScriptVM> active=new ThreadLocal<>();
    static void charge(int cost){
        ScriptVM vm=active.get();
        if(vm!=null&&(vm.budget-=cost)<0)throw limit();
    }
    static class Host extends Obj {
        boolean isInstance(String type){return false;}
        @Override Obj fn(String key,Fn f){
            boolean changes=mutations.contains(key);
            int cost=switch(key){
                case "spawnEntity","spawnItem","spawnXp","teleport","tryTeleport"->4096;
                case "setType","setPermutation","setBlockType","setBlockPermutation","setWaterlogged","applyDamage",
                     "getEntities","getEntitiesAtBlockLocation","setWeather","setTimeOfDay","setAbsoluteTime","setDifficulty",
                     "getScores","getParticipants","getDynamicPropertyTotalByteCount"->1024;
                case "getPlayers","getAllPlayers","getBlock","getBiome","getBlockBelow","getBlockAbove","getTopmostBlock"->96;
                default->changes?256:0;
            };
            return super.fn(key,cost==0?f:a->{
                if(changes)mutable();
                charge(cost);
                return f.call(a);
            });
        }
        @Override Object read(String key){
            if(!containsKey(key))throw new IllegalArgumentException("Unknown API field "+key);
            return get(key);
        }
        @Override void write(String key,Object v){throw new IllegalArgumentException("Read-only API field "+key);}
    }
    // Missing optional signals can be feature-tested. Other host objects stay strict.
    static final class Signals extends Host {
        @Override Object read(String key){return get(key);}
    }
    static class Scope extends Obj {
        final Scope parent;
        Scope(Scope parent){this.parent=parent;}
        Scope iteration(){
            charge(size());
            var next=new Scope(parent);
            next.putAll(this);
            return next;
        }
        Scope owner(String key){
            for(Scope s=this;s!=null;s=s.parent)if(s.containsKey(key))return s;
            throw new IllegalArgumentException("Unknown name "+key);
        }
    }
    static final class Control extends RuntimeException {
        final String kind; final Object result;
        Control(String k,Object r){super(k,null,false,false);kind=k;result=r;}
    }
    static Control limit(){return new Control("script budget exceeded",null);}
    static String str(Object x){
        if(x==JS_NULL)return "null";
        if(x instanceof Number n&&n.doubleValue()==n.longValue())return Long.toString(n.longValue());
        if(x instanceof Map||x instanceof List)return "[object]";
        return x==null?"undefined":x.toString();
    }
    static double num(Object x){
        if(x==JS_NULL)return 0;
        if(x instanceof Boolean b)return b?1:0;
        if(x instanceof Number n)return n.doubleValue();
        try{return Double.parseDouble(str(x));}catch(NumberFormatException ex){return Double.NaN;}
    }
    static boolean truth(Object x){
        return !nullish(x)&&!Boolean.FALSE.equals(x)&&!"".equals(x)&&(!(x instanceof Number n)||n.doubleValue()!=0&&!Double.isNaN(n.doubleValue()));
    }
    static Object binary(String op,Object a,Object b){
        if(op.equals("===")||op.equals("!==")){
            boolean equal=a instanceof Number&&b instanceof Number?num(a)==num(b):a==b||a instanceof String&&a.equals(b);
            return equal==op.equals("===");
        }
        if(op.equals("+")&&(a instanceof String||b instanceof String)){
            String joined=str(a)+str(b);
            if(joined.length()>16384)throw limit();
            return joined;
        }
        double x=num(a),y=num(b);
        return switch(op){
            case "+"->x+y;case "-"->x-y;case "*"->x*y;case "/"->x/y;case "%"->x%y;case "**"->Math.pow(x,y);
            case "<"->x<y;case ">"->x>y;case "<="->x<=y;case ">="->x>=y;
            default->throw new IllegalArgumentException(op);
        };
    }
    static final class Table extends Obj {
        final LinkedHashMap<Object,Object> data=new LinkedHashMap<>();
        final boolean set;
        Table(boolean set){this.set=set;}
        Arr entries(){
            charge(data.size()*3);
            Arr rows=new Arr();
            data.forEach((k,v)->rows.add(new Arr(Arrays.asList(k,set?k:v))));
            return rows;
        }
    }
    static Object iterable(Object value){
        if(value instanceof Table t)return t.set?new Arr(t.data.keySet()):t.entries();
        if(value instanceof String text)return new Arr(text.codePoints().mapToObj(Character::toString).toList());
        if(value instanceof List<?>)return value;
        throw new IllegalArgumentException("Not iterable");
    }
    static Obj collection(boolean set,Object[] args){
        var result=new Table(set);
        var data=result.data;
        Fn add=a->{
            Object k=key(a[0]);
            if(data.size()>=16384&&!data.containsKey(k))throw limit();
            data.put(k,set?true:a[1]);
            result.put("size",(double)data.size());
            return result;
        };
        result.field("size",0d).fn(set?"add":"set",add).fn("get",a->data.get(key(a[0])))
            .fn("has",a->data.containsKey(key(a[0]))).fn("clear",a->{data.clear();result.put("size",0d);return null;})
            .fn("entries",a->result.entries()).fn("forEach",a->{
                Fn fn=(Fn)a[0];charge(data.size());
                for(Object k:data.keySet().toArray())if(data.containsKey(k))fn.call(set?k:data.get(k),k,result);
                return null;
            })
            .fn("keys",a->new Arr(data.keySet())).fn("values",a->new Arr(set?data.keySet():data.values())).fn("delete",a->{
                var k=key(a[0]);boolean had=data.containsKey(k);data.remove(k);result.put("size",(double)data.size());return had;
            });
        if(args.length>0)for(Object item:(List<?>)iterable(args[0])){
            if(set)add.call(item);else add.call(((List<?>)item).toArray());
        }
        return result;
    }
    static Object key(Object k){
        if(k instanceof Number)return num(k);
        if(k==null||k instanceof String||k instanceof Boolean)return k;
        throw new IllegalArgumentException("Expected primitive key");
    }
    static class Arr extends ArrayList<Object>{
        Arr(){}
        Arr(Collection<?> values){super(values);if(size()>16384)throw limit();}
    }
    private static int index(Object v,int length){
        int i=(int)num(v);
        return i<0?Math.max(0,length+i):Math.min(length,i);
    }
    static Object iter(List<?> list,String k,Object[] args){
        Fn fn=(Fn)args[0];
        var out=new Arr();
        int i=0,length=list.size();
        Object acc=null;
        if(k.equals("reduce")){
            if(args.length<2&&length==0)throw new IllegalArgumentException("Empty reduce");
            acc=args.length>1?args[1]:list.get(i++);
        }
        for(;i<length&&i<list.size();i++){
            var v=list.get(i);
            if(k.equals("reduce")){acc=fn.call(acc,v,(double)i,list);continue;}
            var r=fn.call(v,(double)i,list);
            if(k.equals("map"))out.add(r);
            if(k.equals("filter")&&truth(r))out.add(v);
            if(k.equals("some")&&truth(r))return true;
            if(k.equals("every")&&!truth(r))return false;
            if(k.equals("find")&&truth(r))return v;
        }
        return switch(k){case "map","filter"->out;case "some"->false;case "every"->true;case "reduce"->acc;default->null;};
    }
    static Arr sort(Arr target,Object[] args){
        Fn compare=args.length==0?null:(Fn)args[0];
        charge(target.size());
        // Snapshot before invoking user callbacks. Commit only after a successful stable sort.
        Arr sorted=new Arr(target);
        sorted.sort((a,b)->{
            charge(1);
            if(a==null||b==null)return a==b?0:a==null?1:-1;
            if(compare==null)return str(a).compareTo(str(b));
            double d=num(compare.call(a,b));
            return d<0?-1:d>0?1:0;
        });
        for(int i=0;i<sorted.size();i++){
            if(i<target.size())target.set(i,sorted.get(i));else target.add(sorted.get(i));
        }
        return target;
    }
    static Object get(Object value,String k){
        if(value instanceof Obj obj)return obj.read(k);
        if(value instanceof Number number&&k.equals("toFixed"))return (Fn)a->{
            double x=number.doubleValue(),requested=a.length==0?0:num(a[0]);
            int digits=(int)requested;
            if(digits<0||digits>100)throw new IllegalArgumentException("toFixed digits must be 0..100");
            if(!Double.isFinite(x))return str(x);
            if(Math.abs(x)>=1e21)return Double.toString(x).replace(".0E","E").replace("E","e+");
            charge(16+digits);
            return (x<0?"-":"")+new java.math.BigDecimal(Math.abs(x)).setScale(digits,java.math.RoundingMode.HALF_UP).toPlainString();
        };
        if(value instanceof List<?> list){
            if(k.equals("length"))return (double)list.size();
            switch(k){
                case "map","filter","some","every","find","forEach","reduce":return (Fn)a->iter(list,k,a);
                case "slice":return (Fn)a->{int start=a.length>0?index(a[0],list.size()):0;
                    return new Arr(list.subList(start,a.length<2?list.size():Math.max(start,index(a[1],list.size()))));};
                case "join":return (Fn)a->{
                    StringBuilder s=new StringBuilder();
                    for(int i=0;i<list.size();i++){
                        if(i>0)s.append(a.length==0?",":str(a[0]));
                        if(!nullish(list.get(i)))s.append(str(list.get(i)));
                        if(s.length()>16384)throw limit();
                    }
                    return s.toString();
                };
            }
            if(k.equals("sort")&&value instanceof Arr array)return (Fn)a->sort(array,a);
            if(k.equals("splice")&&value instanceof Arr array)return (Fn)a->{
                int start=a.length==0?0:index(a[0],array.size()),left=array.size()-start;
                int count=a.length==0?0:a.length==1?left:Math.min(left,Math.max(0,(int)num(a[1])));
                if(array.size()-count+Math.max(0,a.length-2)>16384)throw limit();
                charge(left+a.length);
                var range=array.subList(start,start+count);var removed=new Arr(range);
                range.clear();
                if(a.length>2)array.addAll(start,Arrays.asList(a).subList(2,a.length));
                return removed;
            };
            if(k.equals("push")&&value instanceof Arr array)return (Fn)a->{if(array.size()+a.length>16384)throw limit();Collections.addAll(array,a);return (double)array.size();};
            if(k.equals("pop")&&value instanceof Arr array)return (Fn)a->array.isEmpty()?null:array.removeLast();
            if(k.equals("includes")||k.equals("indexOf"))return (Fn)a->{
                for(int i=0;i<list.size();i++)if(truth(binary("===",list.get(i),a[0])))return k.equals("includes")?true:(double)i;
                return k.equals("includes")?false:-1d;
            };
            int i=Integer.parseInt(k);return i<0||i>=list.size()?null:list.get(i);
        }
        if(value instanceof String s){
            if(k.equals("length"))return (double)s.length();
            if(!k.isEmpty()&&k.length()<=8&&Character.isDigit(k.charAt(0))){
                int i=Integer.parseInt(k);return i<s.length()?s.substring(i,i+1):null;
            }
            switch(k){
                case "charAt","charCodeAt":return (Fn)a->{
                    int i=a.length==0?0:(int)num(a[0]);
                    if(i<0||i>=s.length())return k.equals("charAt")?"":Double.NaN;
                    return k.equals("charAt")?s.substring(i,i+1):(double)s.charAt(i);
                };
                case "split":return (Fn)a->ScriptValues.split(s,a);
                case "replace":return (Fn)a->ScriptValues.replace(s,a);
                case "trim":return (Fn)a->s.strip();
                case "toLowerCase":return (Fn)a->s.toLowerCase(Locale.ROOT);
                case "toUpperCase":return (Fn)a->s.toUpperCase(Locale.ROOT);
                case "startsWith":return (Fn)a->s.startsWith(str(a[0]));
                case "endsWith":return (Fn)a->s.endsWith(str(a[0]));
                case "slice","substring":return (Fn)a->{
                    int start=a.length==0?0:index(a[0],s.length()),end=a.length<2?s.length():index(a[1],s.length());
                    if(k.equals("substring")){
                        if(a.length>0&&num(a[0])<0)start=0;
                        if(a.length>1&&num(a[1])<0)end=0;
                        return s.substring(Math.min(start,end),Math.max(start,end));
                    }
                    return s.substring(start,Math.max(start,end));
                };
            }
            if(k.equals("includes"))return (Fn)a->s.contains(str(a[0]));
            if(k.equals("indexOf"))return (Fn)a->(double)s.indexOf(str(a[0]));
        }
        throw new IllegalArgumentException("Unavailable property "+k);
    }
    final ScriptAsync async=new ScriptAsync(this);
    final Scope globals=new Scope(null);
    final Obj exported=new Obj();
    final Map<String,ScriptVM> imports=new HashMap<>();
    static final Set<String> assignments=Set.of("=","+=","-=","*=","/=","%=");
    final String namespace;
    int budget,line,depth;
    final String path;
    ScriptVM(String path){
        this.path=path;namespace=path.substring(0,Math.max(0,path.indexOf('/')));
        globals.field("JSON",new Host().fn("parse",a->ScriptValues.parse(str(a[0]))).fn("stringify",a->ScriptValues.stringify(a[0])))
            .field("Date",new Host().fn("now",a->(double)System.currentTimeMillis()))
            .field("Array",new Obj().fn("isArray",a->a[0] instanceof List))
            .field("Object",new Obj().fn("keys",a->new Arr(((Obj)a[0]).keySet())).fn("values",a->new Arr(((Obj)a[0]).values())))
            .fn("Number",a->num(a[0])).fn("String",a->str(a[0])).fn("Boolean",a->truth(a[0]));
        globals.field("undefined",null).field("Infinity",Double.POSITIVE_INFINITY).field("NaN",Double.NaN)
          .fn("Map",a->collection(false,a)).fn("Set",a->collection(true,a))
          .field("Math",new Obj().field("PI",Math.PI).fn("random",a->Math.random())
            .fn("sin",a->Math.sin(num(a[0]))).fn("cos",a->Math.cos(num(a[0]))).fn("abs",a->Math.abs(num(a[0])))
            .fn("floor",a->Math.floor(num(a[0]))).fn("ceil",a->Math.ceil(num(a[0]))).fn("round",a->Math.floor(num(a[0])+.5))
            .fn("sign",a->Math.signum(num(a[0]))).fn("trunc",a->num(a[0])<0?Math.ceil(num(a[0])):Math.floor(num(a[0])))
            .fn("atan2",a->Math.atan2(num(a[0]),num(a[1])))
            .fn("sqrt",a->Math.sqrt(num(a[0]))).fn("pow",a->Math.pow(num(a[0]),num(a[1])))
            .fn("min",a->Arrays.stream(a).mapToDouble(ScriptVM::num).min().orElse(Double.POSITIVE_INFINITY))
            .fn("max",a->Arrays.stream(a).mapToDouble(ScriptVM::num).max().orElse(Double.NEGATIVE_INFINITY)));
        Fn log=a->{System.out.println("[ModLattice] "+path+" "+str(a[0]));return null;};
        globals.field("console",new Obj().fn("log",log).fn("warn",log).fn("error",log));
    }
    Object invoke(Fn fn,Object... args){
        budget=500000;depth=0;
        var previous=active.get();active.set(this);
        try{return fn.call(args);}
        catch(RuntimeException ex){throw new IllegalStateException(path+" L"+line+": "+ex.getMessage(),ex);}
        finally{if(previous==null)active.remove();else active.set(previous);}
    }
    // Decode once at module load. No Gson traversal or numeric parsing per tick.
    static Object[] decode(JsonArray src,int depth){
        if(depth>192)throw limit();
        Object[] out=new Object[src.size()];
        for(int i=0;i<out.length;i++){
            var value=src.get(i);
            if(value.isJsonArray())out[i]=decode(value.getAsJsonArray(),depth+1);
            else{
                var p=value.getAsJsonPrimitive();
                out[i]=p.isBoolean()?p.getAsBoolean():p.isNumber()?p.getAsDouble():p.getAsString();
            }
        }
        return out;
    }
    void start(JsonArray program){invoke(a->eval(decode(program,1),globals));}
    static String s(Object[] n,int i){return (String)n[i];}
    static int integer(Object[] n,int i){return ((Number)n[i]).intValue();}
    static Object[] child(Object[] n,int i){return (Object[])n[i];}
    String property(Object[] n,Scope env){return n[3] instanceof String key?key:str(run(n,3,env));}
    Object run(Object[] n,int i,Scope env){return eval(child(n,i),env);}
    Fn function(Object[] n,Scope env){
        return args->{
            if(++depth>64)throw limit();
            var local=new Scope(env);var names=child(n,3);
            try{
                for(int i=0;i<names.length;i++){
                    Object value=i<args.length?args[i]:null;
                    if(names[i] instanceof Object[] param)
                        local.put(s(param,2),value==null?run(param,3,local):value);
                    else local.put(s(names,i),value);
                }
                if(n.length>5)return async.start(child(n,4),local,s(n,5));
                run(n,4,local);return null;
            }
            catch(Control c){if(c.kind.equals("return"))return c.result;throw c;}
            finally{depth--;}
        };
    }
    boolean loop(Object[] n,int i,Scope env){
        try{run(n,i,env);}catch(Control c){
            if(c.kind.equals("break"))return false;
            if(!c.kind.equals("continue"))throw c;
        }
        return true;
    }
    Object assign(Object[] ref,Scope env,String op,Supplier<Object> rhs,boolean post){
        Object target;String name;
        if(s(ref,0).equals("id")){name=s(ref,2);target=env.owner(name);}
        else if(s(ref,0).equals("get")){target=run(ref,2,env);name=property(ref,env);}
        else throw new IllegalArgumentException("Bad assignment");
        Object prev=op.equals("=")?null:get(target,name);
        Object next=op.equals("=")?rhs.get():binary(op.substring(0,1),prev,rhs.get());
        if(target instanceof Obj obj)obj.write(name,next);
        else if(target instanceof Arr list){
            int i=Integer.parseInt(name);
            if(i==list.size()&&i<16384)list.add(next);else list.set(i,next);
        }
        else throw new IllegalArgumentException("Read-only");
        return post?prev:next;
    }
    Object eval(Object[] n,Scope env){
        if(--budget<0)throw limit();
        line=integer(n,1);
        String tag=s(n,0);
        switch(tag){
            case "none":return null;
            case "null":return JS_NULL;
            case "lit":return n[2];
            case "testWords":{
                String text=str(run(n,2,env));
                if((boolean)n[3])text=text.toLowerCase(Locale.ROOT);
                for(int i=4;i<n.length;i++){
                    String word=s(n,i);
                    charge(1+text.length()/16);
                    boolean start=word.startsWith("^"),end=word.endsWith("$");
                    String part=word.substring(start?1:0,word.length()-(end?1:0));
                    if(start?(end?text.equals(part):text.startsWith(part)):(end?text.endsWith(part):text.contains(part)))return true;
                }
                return false;
            }
            case "is":return run(n,3,env) instanceof Host h&&h.isInstance(s(n,2));
            case "iter":return iterable(run(n,2,env));
            case "export":exported.put(s(n,2),env.owner(s(n,2)).get(s(n,2)));return null;
            case "import":{
                var source=Objects.requireNonNull(imports.get(s(n,2)),"Unavailable module "+s(n,2));
                Object v=source.exported.get(s(n,3));
                if(!(v instanceof Fn f))return v;
                return (Fn)a->{
                    int old=source.budget,previous=source.depth;
                    source.budget=budget;source.depth=depth;
                    try{return f.call(a);}finally{budget=source.budget;source.budget=old;source.depth=previous;}
                };
            }
            case "id":return env.owner(s(n,2)).get(s(n,2));
            case "block":case "vars":{
                var scope=tag.equals("vars")?env:new Scope(env);
                for(int i=2;i<n.length;i++)run(n,i,scope);
                return null;
            }
            case "def":env.put(s(n,2),function(n,env));return null;
            case "fn":return function(n,env);
            case "let":env.put(s(n,2),run(n,3,env));return null;
            case "optional":{var o=run(n,2,env);return nullish(o)?null:get(o,property(n,env));}
            case "get":return get(run(n,2,env),property(n,env));
            case "obj":{
                var obj=new ScriptValues.Record();
                for(int i=2;i<n.length;i++){var pair=child(n,i);obj.put(s(pair,2),run(pair,3,env));}
                return obj;
            }
            case "array":{
                var arr=new Arr();for(int i=2;i<n.length;i++)arr.add(run(n,i,env));return arr;
            }
            case "optionalCall":case "call":{
                Object fn=run(n,2,env);
                if(nullish(fn)&&tag.equals("optionalCall"))return null;
                if(!(fn instanceof Fn f))throw new IllegalArgumentException("Missing function");
                var args=new Object[n.length-3];for(int i=3;i<n.length;i++)args[i-3]=run(n,i,env);
                line=integer(n,1);
                Object result=f.call(args);
                // Host query results are snapshots. Mutating JS array operations
                // must never write into collections owned by the game.
                if(result instanceof List<?> list&&!(result instanceof Arr)){
                    charge(list.size());return new Arr(list);
                }
                return result;
            }
            case "if":return truth(run(n,2,env))?run(n,3,env):run(n,4,env);
            case "throw":throw new IllegalStateException(str(run(n,2,env)));
            case "return":throw new Control(tag,run(n,2,env));
            case "break":case "continue":throw new Control(tag,null);
            case "binary":{
                String op=s(n,2);
                if(assignments.contains(op))return assign(child(n,3),env,op,()->run(n,4,env),false);
                var a=run(n,3,env);
                if(op.equals("&&"))return truth(a)?run(n,4,env):a;
                if(op.equals("??"))return !nullish(a)?a:run(n,4,env);
                if(op.equals("||"))return truth(a)?a:run(n,4,env);
                return binary(op,a,run(n,4,env));
            }
            case "unary":{
                String op=s(n,2);
                if(op.equals("++")||op.equals("--"))return assign(child(n,3),env,op,()->1d,(boolean)n[4]);
                var a=run(n,3,env);
                return switch(op){
                    case "typeof"->a==null?"undefined":a instanceof Fn?"function":a instanceof Number?"number":
                        a instanceof String?"string":a instanceof Boolean?"boolean":"object";
                    case "void"->null;case "!"->!truth(a);case "-"->-num(a);default->num(a);
                };
            }
            case "switch":{
                Object key=run(n,2,env);
                Scope scope=new Scope(env);
                int start=n.length;
                for(int i=3;i<n.length;i++){
                    Object[] arm=child(n,i);
                    if(s(arm,0).equals("default"))start=i;
                    else if(truth(binary("===",key,run(arm,2,scope)))){start=i;break;}
                }
                try{for(int i=start;i<n.length;i++)run(child(n,i),3,scope);}
                catch(Control c){if(!c.kind.equals("break"))throw c;}
                return null;
            }
            case "each":{
                var list=(List<?>)run(n,3,env);
                for(int i=0;i<list.size();i++){var scope=new Scope(env);scope.put(s(n,2),list.get(i));if(!loop(n,4,scope))break;}
                return null;
            }
            case "for":{
                var scope=new Scope(env);
                run(n,2,scope);
                // The initializer and each increment have their own let bindings.
                boolean lexical=(boolean)n[6];
                if(lexical)scope=scope.iteration();
                while(truth(run(n,3,scope))&&loop(n,5,scope)){
                    if(lexical)scope=scope.iteration();
                    run(n,4,scope);
                }
                return null;
            }
            case "try":{
                try{return run(n,2,env);}
                catch(Control c){throw c;}
                catch(RuntimeException e){var local=new Scope(env);local.put(s(n,3),e.getMessage());return run(n,4,local);}
            }
            default:throw new IllegalArgumentException(tag);
        }
    }
}
