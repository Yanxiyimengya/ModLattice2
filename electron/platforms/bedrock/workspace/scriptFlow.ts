// Compile only suspendable functions into flat, resumable instructions. Ordinary
// expressions still use the VM fast path. Each wait saves a program counter and
// lexical scope, never a thread, and never replays earlier world mutations.
import {instruction,type Instruction} from './scriptEncoding';
export function lowerFlow(root:Instruction,fail:(why:string)=>never){
  const ops:Instruction[]=[];
  let serial=0,depth=0;
  type Loop={exit:Instruction[];next:Instruction[];depth:number};
  let loop:Loop|undefined;
  let breakTarget:Pick<Loop,'exit'|'depth'>|undefined;
  const op=(n:Instruction,k:string,...args:Instruction)=>instruction(n[1] as number,k,...args);
  const emit=(n:Instruction)=>{ops.push(n);return n;};
  const temp=()=>"#resume"+serial++;
  const child=(n:Instruction,i:number)=>n[i] as Instruction;
  function mark(list:Instruction[]){for(const n of list)n[2]=ops.length;}
  const skip=(n:Instruction)=>emit(op(n,'jump',0,depth));
  function pause(n:Instruction):boolean{
    return n[0]==='wait'||n[0]==='yield'||n[0]!=='fn'&&n[0]!=='def'&&n.some(x=>Array.isArray(x)&&pause(x));
  }
  function expr(n:Instruction):Instruction{
    if(!pause(n))return n;
    const part=(i:number)=>expr(child(n,i));
    const save=(v:Instruction)=>{
      const name=temp();emit(op(v,'let',name,v));return op(v,'id',name);
    };
    if(n[0]==='wait'){
      const name=temp(),promise=part(2);emit(op(n,'wait',name,promise));return op(n,'id',name);
    }
    if(n[0]==='if'||n[0]==='binary'&&['&&','||','??'].includes(String(n[2]))){
      const branch=n[0]==='if',key=temp();
      emit(op(n,'let',key,part(branch?2:3)));
      const jump=emit(op(n,'branch',0,op(n,'id',key),branch?'&&':n[2]));
      emit(op(n,'let',key,part(branch?3:4)));
      if(branch){const end=skip(n);mark([jump]);emit(op(n,'let',key,part(4)));mark([end]);}
      else mark([jump]);
      return op(n,'id',key);
    }
    if(n[0]==='binary'&&['=','+=','-=','*=','/=','%='].includes(String(n[2]))){
      const lhs=child(n,3);
      if(lhs[0]!=='id'||n[2]!=='=')return fail('portable script L'+n[1]+': use a local variable for the awaited value');
      return op(n,'binary','=',lhs,part(4));
    }
    if(n[0]==='optional'||n[0]==='optionalCall'||n[0]==='yield')return fail('portable script L'+n[1]+': split the suspended expression');
    const result=n.slice(0,2);
    for(const arg of n.slice(2)){
      if(!Array.isArray(arg))result.push(arg);
      else if(arg[0]==='pair')result.push(op(arg,'pair',arg[2],save(expr(child(arg,3)))));
      else result.push(save(expr(arg)));
    }
    return result;
  }
  function enter(n:Instruction){emit(op(n,'enter'));depth++;}
  function leave(n:Instruction){emit(op(n,'leave'));depth--;}
  function statement(n:Instruction){
    const part=(i:number)=>expr(child(n,i));
    const stmt=(i:number)=>statement(child(n,i));
    switch(n[0]){
      case 'block':case 'vars':
        if(n[0]==='block')enter(n);
        for(let i=2;i<n.length;i++)stmt(i);
        if(n[0]==='block')leave(n);
        return;
      case 'return':emit(op(n,'done',part(2)));return;
      case 'yield':emit(op(n,'yield',part(2)));return;
      case 'let':emit(op(n,'let',n[2],part(3)));return;
      case 'if':{
        const no=emit(op(n,'branch',0,part(2),'&&'));stmt(3);
        const end=skip(n);mark([no]);stmt(4);mark([end]);return;
      }
      case 'switch':{
        // Dispatch before emitting bodies so later arms can fall through across a suspension.
        const parent=breakTarget,key=temp(),tests=new Map<number,Instruction>();
        emit(op(n,'let',key,part(2)));enter(n);
        breakTarget={exit:[],depth};
        let fallback=-1;
        for(let i=3;i<n.length;i++){
          const arm=child(n,i);
          if(arm[0]==='default'){fallback=i;continue;}
          const match=op(arm,'binary','===',op(n,'id',key),expr(child(arm,2)));
          tests.set(i,emit(op(arm,'branch',0,match,'||')));
        }
        const miss=skip(n);
        if(fallback<0)breakTarget.exit.push(miss);else tests.set(fallback,miss);
        for(let i=3;i<n.length;i++){
          mark([tests.get(i)!]);statement(child(child(n,i),3));
        }
        mark(breakTarget.exit);breakTarget=parent;leave(n);return;
      }
      case 'break':
        if(!breakTarget)return fail('portable script L'+n[1]+': invalid break');
        breakTarget.exit.push(emit(op(n,'jump',0,breakTarget.depth)));return;
      case 'continue':
        if(!loop)return fail('portable script L'+n[1]+': invalid continue');
        loop.next.push(emit(op(n,'jump',0,loop.depth)));return;
      case 'each':case 'for':{
        const outerBreak=breakTarget;
        const parent=loop;enter(n);loop={next:[],exit:[],depth};
        breakTarget=loop;
        const each=n[0]==='each',array=temp(),index=temp(),arr=op(n,'id',array),idx=op(n,'id',index);
        if(each){emit(op(n,'let',array,part(3)));emit(op(n,'let',index,op(n,'lit',0)));}
        else {stmt(2);if(n[6])emit(op(n,'iteration'));}
        const top=ops.length;
        const condition=each?op(n,'binary','<',idx,op(n,'get',arr,'length')):part(3);
        loop.exit.push(emit(op(n,'branch',0,condition,'&&')));
        if(each){enter(n);emit(op(n,'let',n[2],op(n,'get',arr,idx)));stmt(4);leave(n);}
        else stmt(5);
        mark(loop.next);
        if(each)emit(op(n,'unary','++',idx,false));
        else {if(n[6])emit(op(n,'iteration'));stmt(4);}
        emit(op(n,'jump',top,depth));mark(loop.exit);loop=parent;breakTarget=outerBreak;leave(n);return;
      }
      case 'try':{
        const guard=emit(op(n,'guard',0,n[3],depth));stmt(2);emit(op(n,'release'));
        const end=skip(n);mark([guard]);depth++;stmt(4);leave(n);mark([end]);return;
      }
      default:emit(expr(n));
    }
  }
  statement(root);
  return op(root,'flow',...ops);
}
