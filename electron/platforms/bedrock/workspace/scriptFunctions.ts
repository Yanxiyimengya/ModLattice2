// Translate literal commands only. No shell, eval, arbitrary functions or
// free-form Java command pass-through in a generated data pack.
export type ScriptRule = {event:'interval';ticks:number;commands:string[]} |
  {event:'playerInteractWithBlock'|'playerPlaceBlock';block:string;commands:string[]};
export interface ScriptResources {
  blocks:Set<string>;
  entities:Set<string>;
  particles?:Set<string>;
  items:Set<string>;
}
export function command(text:string,resources:ScriptResources,bad:()=>never):string{
  if(!text||text.length>512||!/^[a-zA-Z0-9_:.,~^@=!\[\] +\-]+$/.test(text))return bad();
  const tokens=text.trim().split(/ +/);
  let cursor=0;
  const take=()=>tokens[cursor++]??bad();
  function number(raw:string,min:number,max:number,integer=false){
    const n=Number(raw);
    if(!/^-?\d+(?:\.\d+)?$/.test(raw)||!Number.isFinite(n)||n<min||n>max||(integer&&!Number.isInteger(n)))return bad();
    return n;
  }
  function resource(kind:keyof ScriptResources,id=take()){
    if(!/^[a-z0-9_]+:[a-z0-9_.-]+$/.test(id)||(!id.startsWith('minecraft:')&&!resources[kind]?.has(id)))return bad();
    return id;
  }
  function selector(){
    const m=/^(@[seap])(?:\[([^\]]+)\])?$/.exec(take());
    if(!m)return bad();
    if(!m[2])return m[1];
    const args:string[]=[],seen=new Set<string>();
    let min:number|undefined,max:number|undefined;
    for(const part of m[2].split(',')){
      const pair=/^(type|tag|c|r|rm)=(.+)$/.exec(part);
      if(!pair||seen.has(pair[1]))return bad();
      const [,k,v]=pair;
      seen.add(k);
      if(k==='type')args.push('type='+resource('entities',v));
      else if(k==='tag'&&/^!?[a-zA-Z0-9_.:-]{1,128}$/.test(v))args.push(part);
      else if(k==='c'&&m[1]==='@e')args.push('sort=nearest','limit='+number(v,1,128,true));
      else if(k==='r')max=number(v,0,512);
      else if(k==='rm')min=number(v,0,512);
      else return bad();
    }
    if(min!==undefined||max!==undefined){
      if((min??0)>(max??Infinity))return bad();
      args.push('distance='+(min??'')+'..'+(max??''));
    }
    return m[1]+'['+args.join(',')+']';
  }
  function position(){
    const parts=[take(),take(),take()];
    if(parts.some(x=>x.startsWith('^'))&&!parts.every(x=>x.startsWith('^')))return bad();
    for(const p of parts)if(p!=='~'&&p!=='^')number(p.replace(/^[~^]/,''),-30000000,30000000);
    return parts.join(' ');
  }
  const out:string[]=[];
  if(tokens[0]==='execute'){
    out.push(take());
    while(tokens[cursor]!=='run'){
      const op=take();
      if(op==='as'||op==='at')out.push(op,selector());
      else if(op==='if'||op==='unless'){
        const kind=take();
        if(kind==='block')out.push(op,kind,position(),resource('blocks'));
        else if(kind==='entity')out.push(op,kind,selector());
        else return bad();
      }else return bad();
    }
    if(out.length===1)return bad();
    out.push(take());
  }
  const op=take();
  out.push(op);
  switch(op){
    case 'give':
      out.push(selector(),resource('items'));
      if(cursor<tokens.length)out.push(String(number(take(),1,64,true)));
      break;
    case 'summon': out.push(resource('entities'),position());break;
    case 'setblock':out.push(position(),resource('blocks'));break;
    case 'damage':out.push(selector(),String(number(take(),1,10000,true)));break;
    case 'tp':
      out.push(selector(),position());
      if(cursor<tokens.length){
        if(take()!=='facing')return bad();
        out.push('facing','entity',selector());
      }
      break;
    case 'tag':{
      const target=selector(),mode=take(),tag=take();
      if(!['add','remove'].includes(mode)||!/^[a-zA-Z0-9_.:-]{1,128}$/.test(tag))return bad();
      out.push(target,mode,tag);break;
    }
    default:return bad();
  }
  if(cursor!==tokens.length)return bad();
  return out.join(' ');
}

export function emitFunctions(ns:string,rules:ScriptRule[],files:Record<string,Uint8Array>){
  const load:string[]=[],tick:string[]=[];
  const write=(path:string,lines:string[])=>{files['data/'+ns+'/function/'+path+'.mcfunction']=Buffer.from(lines.join('\n')+'\n');};
  rules.forEach((rule,i)=>{
    const path='modlattice/event_'+i,id=ns+':'+path;
    if(rule.event==='interval'){
      if(rule.ticks===1){tick.push(id);write(path,rule.commands);}
      else {
        const schedule='schedule function '+id+' '+rule.ticks+'t replace';
        load.push(schedule);
        write(path,[schedule,...rule.commands]);
      }
    }else{
      files['data/'+ns+'/advancement/'+path+'.json']=Buffer.from(JSON.stringify({
        criteria:{triggered:{trigger:rule.event==='playerPlaceBlock'?'minecraft:placed_block':'minecraft:any_block_use',
          conditions:{location:[{condition:'minecraft:location_check',predicate:{block:{blocks:[rule.block]}}}]}}},
        rewards:{function:id}
      }));
      write(path,['advancement revoke @s only '+id,...rule.commands]);
    }
  });
  const tag=(name:string,values:string[])=>{
    files['data/minecraft/tags/function/'+name+'.json']=Buffer.from(JSON.stringify({replace:false,values}));
  };
  if(load.length){write('modlattice/init',load);tag('load',[ns+':modlattice/init']);}
  if(tick.length)tag('tick',tick);
}
