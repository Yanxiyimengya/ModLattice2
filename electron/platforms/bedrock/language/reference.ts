import ts from 'typescript';
import {coreTypes} from '../../../application/scriptApi';
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import type { ApiEntry, ReferenceTarget, ScriptReference } from '../../../application/scriptHelp';
import { compatibleUI, dependencies, readType } from './versions';
import { release } from '../compatibility/target';
import { argumentLimit, bridgeMember, componentIds, enums, events, javaTypes, lookupCapability, methods, properties, writable } from '../../../application/scriptApi';

const aliases=new Map(Object.entries({
  BlockEntities:'blockEntities',World:'world',System:'system',JavaServer:'java',JavaClient:'client',
  JavaClientEvents:'client.afterEvents',JavaServerEvents:'java.afterEvents',WorldBeforeEvents:'world.beforeEvents',WorldAfterEvents:'world.afterEvents',
  SystemBeforeEvents:'system.beforeEvents',SystemAfterEvents:'system.afterEvents'
}));
const compact=(s:string)=>s.replace(/\s+/g,' ').trim();
function notes(node:ts.Node){
  const tags=ts.getJSDocTags(node);
  const docs=ts.getJSDocCommentsAndTags(node).find(ts.isJSDoc);
  const tag=(name:string)=>ts.getTextOfJSDocComment(tags.find(t=>t.tagName.text===name)?.comment);
  const clean=(value:string)=>compact(value.replace(/\{@link ([^}]+)\}/g,'$1'));
  const params=new Map(tags.filter(ts.isJSDocParameterTag).map(p=>[p.name.getText(),clean(ts.getTextOfJSDocComment(p.comment)??'')]));
  const example=tag('example')?.split('```')[1]?.replace(/^[^\n]*\n/,'').trim();
  const description=[ts.getTextOfJSDocComment(docs?.comment),tag('remarks'),tag('returns')].filter(Boolean).map(v=>clean(v!)).join(' ');
  return {params,info:{description,example,deprecated:tags.some(t=>t.tagName.text==='deprecated')}};
}

function parameters(node:ts.SignatureDeclaration,params:Map<string,string>){
  return node.parameters.map(p=>({name:p.name.getText(),type:p.type?.getText()??'',optional:!!(p.questionToken||p.initializer),
    description:params.get(p.name.getText())}));
}
function indexModule(module:string,source:string,entries:ApiEntry[]){
  const file=ts.createSourceFile('reference.d.ts',source,ts.ScriptTarget.Latest,true);
  const bridge=['@minecraft/server','@minecraft/server-ui','@modlattice/java','@modlattice/core'].includes(module);
  for(const node of file.statements){
    if(!ts.canHaveModifiers(node)||!ts.getModifiers(node)?.some(m=>m.kind===ts.SyntaxKind.ExportKeyword))continue;
    if(ts.isFunctionDeclaration(node)&&node.name){
      const doc=notes(node);
      entries.push({id:node.name.text,name:node.name.text,kind:'method',module,java:'unmapped',
        signature:compact(node.getText()),params:parameters(node,doc.params),returns:node.type?.getText(),...doc.info});
      continue;
    }
    if(ts.isVariableStatement(node)){
      for(const item of node.declarationList.declarations){
        const id=item.name.getText();
        if(![...aliases.values()].includes(id))entries.push({id,name:id,module,kind:'constant',java:'unmapped',
          signature:compact(node.getText()),returns:item.type?.getText(),...notes(node).info});
      }
      continue;
    }
    if(!(ts.isClassDeclaration(node)||ts.isInterfaceDeclaration(node)||ts.isEnumDeclaration(node)||ts.isTypeAliasDeclaration(node))||!node.name)continue;
    const owner=node.name.text;
    const base='heritageClauses' in node?node.heritageClauses?.[0]?.types[0]?.expression.getText():undefined;
    const mapped=bridge&&[events,methods,properties,enums].some(table=>Object.hasOwn(table,owner));
    const kind=ts.isEnumDeclaration(node)?'enum':'type';
    const signature=ts.isTypeAliasDeclaration(node)?compact(node.getText()).slice(0,800):
      compact(node.getText().split('{',1)[0]);
    const type:ApiEntry={id:owner,name:owner,module,kind,signature,base,...notes(node).info,
      java:mapped?'mapped':ts.isInterfaceDeclaration(node)||ts.isTypeAliasDeclaration(node)?'context':'unmapped'};
    entries.push(type);
    if(ts.isTypeAliasDeclaration(node))continue;
    for(const item of node.members){
      if(ts.canHaveModifiers(item)&&ts.getModifiers(item)?.some(m=>m.kind===ts.SyntaxKind.PrivateKeyword||m.kind===ts.SyntaxKind.ProtectedKeyword))continue;
      const call=ts.isMethodDeclaration(item)||ts.isMethodSignature(item)||ts.isConstructorDeclaration(item);
      const name=ts.isConstructorDeclaration(item)?'constructor':item.name&&ts.isStringLiteral(item.name)?item.name.text:item.name?.getText();
      if(!name||!/^[$\w]+$/.test(name))continue;
      const id=(aliases.get(owner)??owner)+'.'+name;
      const isEvent=bridge&&Object.hasOwn(events,owner);
      const support=bridge?bridgeMember(owner,name):'unmapped';
      const java=support==='context'&&!ts.isInterfaceDeclaration(node)?'unmapped':support;
      const doc=notes(item);
      const entry:ApiEntry={id,name,owner,module,kind:isEvent?'event':call?'method':kind==='enum'?'constant':'property',
        signature:compact(item.getText()),java,...doc.info};
      if(call||ts.isPropertyDeclaration(item)||ts.isPropertySignature(item))
        entry.returns=ts.isConstructorDeclaration(item)?owner:item.type?.getText();
      if(call){
        entry.params=parameters(item,doc.params);
        if(java==='mapped')entry.maxArgs=argumentLimit(owner,name);
      }
      if(java==='mapped'){
        if(type.java==='unmapped')type.java='context';
        if(isEvent||call){
          const details=lookupCapability(id);
          if(isEvent){
            entry.fields=details.fields as string[];
            entry.cancel=details.cancellable===true;
          }else if(Array.isArray(details.options)&&details.options.length)entry.options=details.options as string[];
        }else if(kind!=='enum')entry.writable=writable[owner]?.includes(name)===true||name==='cancel'&&owner.endsWith('BeforeEvent');
      }
      entries.push(entry);
    }
  }
}

export function buildReference(target:ReferenceTarget):ScriptReference{
  const profile=release(target.version);
  const core='@minecraft/server',ui=core+'-ui';
  // Offer the release baseline for unpinned modules, never silently replace a bad pin.
  const config={target:target.version,beta:target.beta},server=target.server??profile?.server;
  const uiVersion=target.ui??compatibleUI(config,server);
  const pins=[{module_name:core,version:server},...(uiVersion?[{module_name:ui,version:uiVersion}]:[]),...target.extra??[]];
  const sdk=dependencies(JSON.stringify({dependencies:pins}),config);
  const entries:ApiEntry[]=[];
  for(const row of sdk.selected.values())indexModule(row.name,readType(row),entries);
  // The SDK declares playAnimation on Entity, but only Java players have a pose binding.
  const pose=entries.find(e=>e.id==='Entity.playAnimation');
  if(pose&&!entries.some(e=>e.id==='Player.playAnimation'))entries.push({...pose,owner:'Player',id:'Player.playAnimation',
    java:bridgeMember('Player',pose.name),maxArgs:argumentLimit('Player',pose.name)});
  indexModule('@modlattice/java',javaTypes.slice(javaTypes.indexOf('{')+1,javaTypes.lastIndexOf('}')),entries);
  indexModule('@modlattice/core',coreTypes.slice(coreTypes.indexOf('{')+1,coreTypes.lastIndexOf('}')),entries);
  for(const [name,id] of Object.entries(componentIds)){
    const owner='Entity'+name+'Component';
    if(!entries.some(e=>e.module===core&&e.id===owner))continue;
    entries.push({id:'minecraft:'+id,kind:'component',module:core,name:'minecraft:'+id,java:'mapped',
      signature:'entity.getComponent("minecraft:'+id+'")',returns:owner+' | undefined'});
  }
  return {server:sdk.selected.get(core)?.version,ui:sdk.selected.get(ui)?.version,issues:sdk.issues.map(i=>i.reason),entries};
}

if(!isMainThread&&parentPort)parentPort.postMessage(buildReference(workerData));
