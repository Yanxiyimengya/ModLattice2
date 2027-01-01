import {BlockTree,Registry,type Block,type Definition} from '../../../composition/tree';
import {actions,compileStep,parseStep,step,tests,type Action,type Guard,type Step} from './quest';

export type Labels=Record<Action|Guard['kind']|'raw'|'every'|'actions',string>;
export const numbered=(type:string)=>/Score$|^(give|clear|item|noItem|score)$/.test(type);
export const isTest=(type:string)=>tests.some(k=>k===type);

export function fromStep(registry:Registry,s:Step){
  const {kind,guards,...data}=s;
  const block=registry.create(kind,data);
  block.slots.when=guards.map(({kind,...values})=>registry.create(kind,values));
  return block;
}
export function decode(registry:Registry,line:string,npc:boolean){
  const s=parseStep(line,npc);
  return s?fromStep(registry,s):registry.create('raw',{id:line});
}
export function encode(block:Block,npc:boolean){
  const {type,params:p}=block;
  if(type==='raw')return typeof p.id==='string'&&p.id.trim()&&!/[\r\n\0]/.test(p.id)?p.id:undefined;
  return compileStep({kind:type as Action,id:String(p.id),actor:String(p.actor),count:Number(p.count),slash:!!p.slash,
    guards:(block.slots.when??[]).map(g=>({kind:g.type as Guard['kind'],id:String(g.params.id),count:Number(g.params.count)}))},npc);
}
export function questTree(l:Labels,npc:boolean,lines:string[],hud=false){
  const types=actions.filter(k=>npc||k!=='open'&&k!=='change');
  const root:Definition={type:'sequence',label:l.actions,group:'action',tone:'blue',icon:'',hidden:true,
    slots:{commands:{accepts:[...types,'raw'],...(hud?{min:1,max:1}:{})}}};
  const registry=new Registry(root);
  for(const type of types){
    const branch=type==='open'||type==='change',state=type.endsWith('Tag')||type.endsWith('Score');
    registry.register({type,label:l[type],group:'action',hidden:hud,tone:branch?'purple':state?'green':'blue',
      icon:branch?'M5 6h14v12H9l-4 3z M8 10h8 M8 14h5':state?'M4 5h10l7 7-9 9-8-8z M8 9h1':'M6 4v16l13-8z',
      slots:{when:{accepts:tests.filter(k=>!branch||k!=='noItem'),emptyLabel:l.every}}});
  }
  for(const type of tests)registry.register({type,label:l[type],group:'condition',tone:'amber',shape:'predicate',
    icon:'M12 2 2 12l10 10 10-10z M8 12l3 3 5-6'});
  registry.register({type:'raw',hidden:hud,label:l.raw,group:'raw',tone:'muted',icon:'M8 6l-6 6 6 6M16 6l6 6-6 6M14 3l-4 18'});
  const tree=registry.create(root.type);
  tree.slots.commands=lines.map(line=>decode(registry,line,npc));
  const model:BlockTree=new BlockTree(registry,{root:root.type,allow:(child,to)=>{
    if(child.type!=='score'&&child.type!=='item')return true;
    const owner=model.row(to.parent)!.block;
    return child.type==='item'&&!['open','change'].includes(owner.type)||
      !owner.slots.when?.some(other=>other.id!==child.id&&other.type===child.type);
  }},tree);
  function create(type:string){
    if(type==='raw')return registry.create(type,{id:''});
    if(isTest(type))return registry.create(type,{id:'',count:1});
    return fromStep(registry,step(type as Action,npc));
  }
  return {model,create};
}
