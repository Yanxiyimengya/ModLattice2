package org.modlattice.items;

import com.google.gson.Strictness;
import com.google.gson.stream.*;
import java.io.*;
import java.util.*;
import static org.modlattice.items.ScriptVM.*;

// Only script data crosses the JSON boundary. Never reflect over host objects.
final class ScriptValues {
    static final int MAX=16384;
    static final class Record extends Obj {}
    static Object parse(String text){
        if(text.length()>MAX)throw limit();
        charge(text.length());
        try(var r=new JsonReader(new StringReader(text))){
            r.setStrictness(Strictness.STRICT);
            Object v=read(r,0);
            if(r.peek()!=JsonToken.END_DOCUMENT)throw new IllegalArgumentException("Trailing JSON");
            return v;
        }catch(IOException e){throw new IllegalArgumentException("Invalid JSON",e);}
    }
    private static Object read(JsonReader r,int depth)throws IOException{
        if(depth>64)throw limit();
        return switch(r.peek()){
            case BEGIN_ARRAY->{var a=new Arr();r.beginArray();while(r.hasNext())a.add(read(r,depth+1));r.endArray();yield a;}
            case BEGIN_OBJECT->{var o=new Record();r.beginObject();while(r.hasNext())o.put(r.nextName(),read(r,depth+1));r.endObject();yield o;}
            case STRING->r.nextString();case NUMBER->r.nextDouble();case BOOLEAN->r.nextBoolean();
            case NULL->{r.nextNull();yield JS_NULL;}
            default->throw new IllegalArgumentException("Invalid JSON");
        };
    }
    static String stringify(Object v){
        var out=new StringWriter();
        try(var w=new JsonWriter(out)){
            write(w,v,out.getBuffer(),new IdentityHashMap<>());
            charge(out.getBuffer().length());
            return out.toString();
        }catch(IOException e){throw new IllegalArgumentException("Invalid JSON",e);}
    }
    private static void write(JsonWriter w,Object v,StringBuffer out,IdentityHashMap<Object,Boolean> stack)throws IOException{
        if(stack.size()>64||out.length()>MAX)throw limit();
        if(nullish(v))w.nullValue();
        else if(v instanceof String s){if(s.length()>MAX)throw limit();w.value(s);}
        else if(v instanceof Boolean b)w.value(b);
        else if(v instanceof Number n){
            if(!Double.isFinite(n.doubleValue()))w.nullValue();
            else if(n.doubleValue()==n.longValue())w.value(n.longValue());
            else w.value(n.doubleValue());
        }else{
            if(stack.put(v,true)!=null)throw new IllegalArgumentException("Circular JSON");
            if(v instanceof Record o){
                w.beginObject();
                for(var e:o.entrySet()){w.name(e.getKey());write(w,e.getValue(),out,stack);}
                w.endObject();
            }else if(v instanceof List<?> a){
                w.beginArray();for(var x:a)write(w,x,out,stack);w.endArray();
            }else throw new IllegalArgumentException("Expected plain JSON data");
            stack.remove(v);
        }
        if(out.length()>MAX)throw limit();
    }
    static Arr split(String s,Object[] a){
        charge(s.length());
        var parts=new Arr();
        long max=a.length<2||a[1]==null?MAX:((long)num(a[1]))&0xffffffffL;
        if(max==0)return parts;
        if(a.length==0||a[0]==null){parts.add(s);return parts;}
        String sep=str(a[0]);
        for(int start=0;parts.size()<max;){
            if(sep.isEmpty()&&start==s.length())break;
            int end=sep.isEmpty()?start+1:s.indexOf(sep,start);
            if(parts.size()>=MAX)throw limit();
            if(end<0){parts.add(s.substring(start));break;}
            parts.add(s.substring(start,end));start=end+sep.length();
        }
        return parts;
    }
    static String replace(String s,Object[] a){
        String key=str(a[0]);
        charge(s.length());
        int at=s.indexOf(key);
        if(at<0)return s;
        String before=s.substring(0,at),after=s.substring(at+key.length());
        var out=new StringBuilder(before);
        if(a[1] instanceof Fn fn)out.append(str(fn.call(key,(double)at,s)));
        else{
            String sub=str(a[1]);
            for(int i=0;i<sub.length();i++){
                char c=sub.charAt(i);
                if(c=='$'&&i+1<sub.length()&&"$&\u0060'".indexOf(sub.charAt(i+1))>=0)
                    out.append(switch(sub.charAt(++i)){case '$'->"$";case '&'->key;case '\''->after;default->before;});
                else out.append(c);
                if(out.length()>MAX)throw limit();
            }
        }
        if(out.length()+after.length()>MAX)throw limit();
        return out.append(after).toString();
    }
}
