package org.modlattice.items;

import java.util.*;
import java.util.function.Consumer;
import java.util.function.BooleanSupplier;
import static org.modlattice.items.ScriptVM.*;

// Cooperative tasks. All continuations run on the server thread under the
// invoking module's normal instruction budget and before-event restrictions.
final class ScriptAsync {
    final ScriptVM vm;
    final ArrayDeque<Fn> ready=new ArrayDeque<>();
    final LinkedHashMap<Integer,Task> jobs=new LinkedHashMap<>();
    int serial;
    ScriptAsync(ScriptVM vm){this.vm=vm;}
    void queue(Fn fn){if(ready.size()>=1024)throw limit();ready.add(fn);}
    final class Promise extends Host {
        private final List<Runnable> listeners=new ArrayList<>();
        Object value;
        boolean settled,failed,handled;
        Promise(){
            fn("then",a->chain(a.length>0?(Fn)a[0]:null,a.length>1?(Fn)a[1]:null,false));
            fn("catch",a->chain(null,(Fn)a[0],false));
            fn("finally",a->chain((Fn)a[0],(Fn)a[0],true));
        }
        void listen(Runnable listener){
            handled=true;
            if(settled)listener.run();
            else {if(listeners.size()>=512)throw limit();listeners.add(listener);}
        }
        void finish(Object result,boolean failure){
            if(settled)return;
            if(result==this){result="Circular promise";failure=true;}
            if(!failure&&result instanceof Promise other){other.listen(()->finish(other.value,other.failed));return;}
            value=result;failed=failure;settled=true;
            for(var notify:listeners)notify.run();
            listeners.clear();
            if(failed&&!handled)queue(a->{if(!handled)throw new IllegalStateException("Unhandled rejection: "+str(value));return null;});
        }
        Promise chain(Fn yes,Fn no,boolean last){
            var next=new Promise();
            listen(()->queue(a->{
                Fn cb=failed?no:yes;
                try{
                    if(cb==null)next.finish(value,failed);
                    else if(!last)next.finish(cb.call(value),false);
                    else if(cb.call() instanceof Promise p)p.listen(()->next.finish(p.failed?p.value:value,p.failed||failed));
                    else next.finish(value,failed);
                }catch(Control ex){throw ex;}catch(RuntimeException ex){next.finish(ex.getMessage(),true);}
                return null;
            }));
            return next;
        }
    }
    Promise waitTicks(Object[] args,Fn schedule){
        Promise p=new Promise();
        schedule.call((Fn)a->{p.finish(null,false);return null;},args[0]);return p;
    }
    Object start(Object[] body,Scope local,String kind){
        var task=new Task(body,local,kind.equals("async")?new Promise():null);
        if(task.result==null)return task;
        task.resume();return task.result;
    }
    Object job(Object value){
        if(!(value instanceof Task t)||t.result!=null||t.started)throw new IllegalArgumentException("Expected an unused generator");
        if(jobs.size()>=128)throw limit();
        t.started=true;jobs.put(++serial,t);return (double)serial;
    }
    void advance(Consumer<Fn> invoke,BooleanSupplier available){
        // Snapshot both queues. A self-rescheduling handler cannot starve the
        // next server tick or run a generator twice in the same tick.
        var keys=jobs.isEmpty()?List.<Integer>of():List.copyOf(jobs.keySet());
        for(int i=ready.size();i>0&&available.getAsBoolean();i--)invoke.accept(ready.removeFirst());
        for(int id:keys){
            if(!available.getAsBoolean())return;
            var job=jobs.get(id);
            if(job==null)continue;
            // Rotate under contention while keeping the handle live for clearJob.
            jobs.putLast(id,job);
            invoke.accept(a->{
                try{job.resume();}finally{if(job.done)jobs.remove(id);}
                return null;
            });
        }
    }
    record Guard(int pc,int depth,String variable){}
    final class Task {
        final Object[] code;
        final Promise result;
        final ArrayDeque<Guard> guards=new ArrayDeque<>();
        Scope env;
        int pc=2,depth;
        boolean started,done;
        Task(Object[] code,Scope env,Promise p){this.code=code;this.env=env;result=p;}
        void unwind(int target){while(depth>target){depth--;env=env.parent;}}
        void fail(Object error){
            if(guards.isEmpty()){
                done=true;
                if(result==null)throw new IllegalStateException(str(error));
                result.finish(error,true);return;
            }
            var g=guards.pop();unwind(g.depth);env=new Scope(env);depth++;env.put(g.variable,error);pc=g.pc;
        }
        void resume(){
            while(!done&&pc<code.length){
                if(--vm.budget<0){done=true;throw limit();}
                var node=child(code,pc++);vm.line=integer(node,1);
                try{
                    switch(s(node,0)){
                        case "enter":env=new Scope(env);depth++;break;
                        case "iteration":env=env.iteration();break;
                        case "leave":unwind(depth-1);break;
                        case "jump":{
                            pc=integer(node,2)+2;unwind(integer(node,3));
                            while(!guards.isEmpty()&&guards.peek().depth>=depth)guards.pop();
                            break;
                        }
                        case "branch":{
                            var v=vm.run(node,3,env);
                            boolean run=switch(s(node,4)){case "??"->nullish(v);case "||"->!truth(v);default->truth(v);};
                            if(!run)pc=integer(node,2)+2;
                            break;
                        }
                        case "guard":guards.push(new Guard(integer(node,2)+2,depth,s(node,3)));break;
                        case "release":guards.pop();break;
                        case "done":{
                            var v=vm.run(node,2,env);done=true;if(result!=null)result.finish(v,false);return;
                        }
                        case "yield":vm.run(node,2,env);return;
                        case "wait":{
                            Object v=vm.run(node,3,env);String name=s(node,2);
                            if(v instanceof Promise p)p.listen(()->queue(a->{
                                if(p.failed)fail(p.value);else env.put(name,p.value);resume();return null;
                            }));
                            else queue(a->{env.put(name,v);resume();return null;});
                            return;
                        }
                        default:vm.eval(node,env);
                    }
                }catch(Control c){done=true;throw c;}
                catch(RuntimeException ex){fail(ex.getMessage());}
            }
            if(!done){done=true;if(result!=null)result.finish(null,false);}
        }
    }
}
