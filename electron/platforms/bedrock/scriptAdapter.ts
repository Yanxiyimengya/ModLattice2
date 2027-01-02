import ts from 'typescript';
import {parseScript} from './workspace/scriptSource';
import {scriptBindings} from './workspace/scriptBindings';
import {coreExports,scriptMarker} from '../../application/scriptApi';
import {needsResources,publicId,resourceKind,scriptResources,trialEffects} from '../../application/scriptResources';
import {versionNumber} from './compatibility/target';
import {failure} from '../../i18n';

// Adapt emitted JS only. Keep source locations and native-only modules intact.
export function bedrockScript(path:string,text:string,storagePath:string,version:string,usablePath?:string){
  const common=scriptMarker(text)==='common';
  if(!common&&!text.includes('@modlattice/core'))return;
  const use=usablePath&&text.includes('itemUse');
  const parsed=needsResources(text)||use?parseScript(text,path,reason=>{throw failure('errors.file',{path:'/'+path,reason});}):undefined;
  const file=parsed?.file??ts.createSourceFile(path,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
  const edits:{start:number;end:number;value:string}[]=[];
  const replace=(n:ts.Node,value:string,end=n.end)=>edits.push({start:n.getStart(file),end,value});
  function fail(n:ts.Node,reason:string):never{
    const line=file.getLineAndCharacterOfPosition(n.getStart(file)).line+1;
    throw failure('errors.file',{path:'/'+path+':'+line,reason});
  }
  let storage=false,relay=false;
  const worlds=new Set<ts.ImportSpecifier>();
  for(const stmt of file.statements){
    if(!ts.isImportDeclaration(stmt)&&!ts.isExportDeclaration(stmt))continue;
    const ref=stmt.moduleSpecifier;
    if(!ref||!ts.isStringLiteralLike(ref)||ref.text!=='@modlattice/core')continue;
    const names=ts.isImportDeclaration(stmt)?stmt.importClause?.namedBindings:stmt.exportClause;
    if(!names||!('elements' in names))return fail(stmt,'@modlattice/core requires named imports');
    const groups=new Map<string,string[]>();
    for(const binding of names.elements){
      const key=(binding.propertyName??binding.name).text;
      if(key==='world'&&ts.isImportSpecifier(binding))worlds.add(binding);
      if(!coreExports.includes(key))fail(binding,'@modlattice/core.'+key);
      const target=key==='blockEntities'?storagePath:'@minecraft/server';
      if(target===storagePath)storage=true;
      if(!groups.has(target))groups.set(target,[]);
      groups.get(target)!.push(binding.getText(file));
    }
    const verb=ts.isImportDeclaration(stmt)?'import':'export';
    replace(stmt,[...groups].map(([target,keys])=>verb+' { '+keys.join(', ')+' } from '+JSON.stringify(target)+';').join(' '));
  }
  if(!common&&!edits.length)return;
  let helper='__mlMedia';
  while(text.includes(helper))helper+='_';
  const bindings=parsed&&scriptBindings(file,parsed.checker);
  const ids:Record<string,string>={};
  const available=(kind:string,key:string)=>kind!=='effect'||!trialEffects.has(key)||versionNumber(version)>=versionNumber('1.21.0');
  function bind(kind:string,key:string,id:string){
    const prefix=kind==='sound'||kind==='effect'&&versionNumber(version)<versionNumber('1.21.20')?'':'minecraft:';
    const value=prefix+scriptResources[kind][key].split(' ')[0];
    if(id!==value)ids[id]=value;
  }
  const dynamic=new Set<string>();
  let wrap=false,optional=false;
  function visit(node:ts.Node){
    // Redirect only the imported common signal, never a shadowed object or native SDK import.
    if(use&&parsed&&ts.isPropertyAccessExpression(node)&&node.name.text==='itemUse'&&
      ts.isPropertyAccessExpression(node.expression)&&node.expression.name.text==='afterEvents'){
      const world=node.expression.expression;
      if(ts.isIdentifier(world)&&parsed.checker.getSymbolAtLocation(world)?.declarations?.some(d=>ts.isImportSpecifier(d)&&worlds.has(d))){
        replace(node,helper+'Use');
        relay=true;
        return;
      }
    }
    if(ts.isCallExpression(node)&&(ts.isPropertyAccessExpression(node.expression)||ts.isElementAccessExpression(node.expression))){
      const callee=node.expression,expression=callee.expression;
      const method=ts.isPropertyAccessExpression(callee)?callee.name.text:ts.isStringLiteralLike(callee.argumentExpression)?callee.argumentExpression.text:'';
      const kind=resourceKind(method),arg=node.arguments[0];
      if(kind&&arg&&bindings?.gameObject(expression)){
        bindings.trace(arg,x=>{
          if(!ts.isStringLiteralLike(x))return;
          const key=publicId(kind,x.text);
          if(key){
            if(!available(kind,key))fail(x,'Bedrock '+version+' · '+kind+' '+x.text);
            if(x===arg)bind(kind,key,x.text);
          }else if(!x.text.includes(':')||x.text.startsWith('minecraft:'))fail(x,'unknown common '+kind+' '+x.text);
        });
        if(!ts.isStringLiteralLike(arg))dynamic.add(kind);
        wrap=true;
        // Replace only the method and argument boundary, preserving nested calls and evaluation order.
        replace(node,helper+'(',expression.getStart(file));
        const guarded=ts.isOptionalChain(node);
        optional||=guarded;
        edits.push({start:expression.end,end:arg.getStart(file),value:','+JSON.stringify(method)+(guarded?')?.(':',')});
      }
    }
    ts.forEachChild(node,visit);
  }
  if(bindings)visit(file);
  let cursor=0,output='';
  for(const edit of edits.sort((a,b)=>a.start-b.start)){
    output+=text.slice(cursor,edit.start)+edit.value;
    cursor=edit.end;
  }
  text=output+text.slice(cursor);
  if(wrap){
    for(const kind of dynamic)for(const [key,names] of Object.entries(scriptResources[kind])){
      if(!available(kind,key))continue;
      for(const alias of [key,...names.split(' ')]){
        bind(kind,key,alias);
        bind(kind,key,'minecraft:'+alias);
      }
    }
    text='const '+helper+'Ids='+JSON.stringify(ids)+';let '+helper+'Warn=false;'+
      'function '+helper+'(obj,method,id,...args){'+
      (optional?'if(arguments.length===2)return obj?.[method]==null?undefined:(...a)=>'+helper+'(obj,method,...a);':'')+
      'const key='+helper+'Ids[id]??id;'+
      'if(method!=="spawnParticle"&&method!=="playSound")return obj[method](key,...args);'+
      'try{return obj[method](key,...args)}catch(e){if(!'+helper+'Warn)console.warn("[ModLattice] "+method+" "+id+" "+e);'+helper+'Warn=true}}'+text;
  }
  if(relay)text='import {itemUse as '+helper+'Use} from '+JSON.stringify(usablePath)+';'+text;
  return {text,storage};
}
