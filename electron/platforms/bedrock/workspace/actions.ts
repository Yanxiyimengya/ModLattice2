import {serverModule} from '../../../application/scriptApi';
import ts from 'typescript';
import {parseScript,type ParsedScript} from './scriptSource';
import type { PortableAction } from '../../../application/itemTargets';
import {command,type ScriptResources,type ScriptRule} from './scriptFunctions';

export const portableExample = `import { world } from "@modlattice/core";
world.afterEvents.itemCompleteUse.subscribe(event => {
  if (event.itemStack.typeId === "example:berry") {
    event.source.sendMessage("Yum!");
  }
});`;

export const intervalExample = `import { system, world } from "@modlattice/core";
system.runInterval(() => {
  world.getDimension("overworld").runCommand("execute as @a at @s if block ~ ~-1 ~ example:plant run give @s example:seed 1");
}, 200);`;
export const blockExample = `import { world } from "@modlattice/core";
world.afterEvents.playerInteractWithBlock.subscribe(event => {
  if (event.block.typeId === "example:plant") {
    event.player.sendMessage("Harvest");
    event.player.runCommand("give @s example:seed 1");
  }
});`;

// Check the portable subset when exporting Java. Never evaluate project code.
export function compileActions(source:string|ParsedScript,items:ReadonlyMap<string,{food?:unknown;actions?:PortableAction[]}>,
  fail:(field:string)=>never,resources:ScriptResources){
  const parsed=typeof source==='string'?parseScript(source,'logic.ts',fail):source;
  const {file}=parsed;
  const rules:ScriptRule[]=[];
  const pending=new Map<string,{actions:PortableAction[]}>();
  function bad(n:ts.Node):never{return fail('portable script L'+(file.getLineAndCharacterOfPosition(n.getStart(file)).line+1)+': '+n.getText(file).slice(0,80));}
  function path(n:ts.Expression):string{
    if(ts.isIdentifier(n))return n.text;
    if(ts.isPropertyAccessExpression(n)&&!n.questionDotToken)return path(n.expression)+'.'+n.name.text;
    return '';
  }
  function literal(n:ts.Expression):string{return ts.isStringLiteral(n)||ts.isNoSubstitutionTemplateLiteral(n)?n.text:bad(n);}
  function positive(n:ts.Expression,max:number){
    if(!ts.isNumericLiteral(n))return bad(n);
    const value=Number(n.text);
    return Number.isInteger(value)&&value>=1&&value<=max?value:bad(n);
  }
  // The bundle has already resolved side-effect dependencies.
  const [head,...rest]=file.statements.filter(s=>!ts.isImportDeclaration(s)||
    !parsed.typeOnly(s)&&(typeof source==='string'||!!s.importClause||!ts.isStringLiteral(s.moduleSpecifier)||!s.moduleSpecifier.text.startsWith('.')));
  if(!head||!ts.isImportDeclaration(head)||!serverModule(literal(head.moduleSpecifier)??'')||!rest.length||
    head.importClause?.isTypeOnly||head.importClause?.name)return fail('@modlattice/core');
  const names=head.importClause?.namedBindings;
  if(!names||!ts.isNamedImports(names))return bad(head);
  const imports=new Set<string>();
  for(const binding of names.elements){
    if(parsed.erased(binding))continue;
    const name=binding.name.text;
    if(binding.propertyName||binding.isTypeOnly||!['world','system'].includes(name)||imports.has(name))return bad(binding);
    imports.add(name);
  }
  if(!imports.has('world'))return bad(head);
  function actions(body:ts.Statement,actor:string,item?:{actions?:PortableAction[]}){
    const commands:string[]=[];
    const list=ts.isBlock(body)?body.statements:[body];
    if(!list.length||list.length>32)return bad(body);
    for(const stmt of list){
      if(!ts.isExpressionStatement(stmt)||!ts.isCallExpression(stmt.expression)||stmt.expression.questionDotToken||
        stmt.expression.arguments.length!==1)return bad(stmt);
      const {expression:member,arguments:[arg]}=stmt.expression;
      if(!ts.isPropertyAccessExpression(member)||member.questionDotToken)return bad(stmt);
      const op=member.name.text,receiver=member.expression;
      if(!actor){
        if(path(receiver)==='world'&&op==='sendMessage'){
          commands.push('tellraw @a '+JSON.stringify({text:literal(arg)}));continue;
        }
        if(op!=='runCommand'||!ts.isCallExpression(receiver)||receiver.questionDotToken||
          path(receiver.expression)!=='world.getDimension'||receiver.arguments.length!==1)return bad(stmt);
        const dim=literal(receiver.arguments[0]);
        if(!['overworld','nether','the_end'].includes(dim))return bad(receiver);
        commands.push('execute in minecraft:'+(dim==='nether'?'the_nether':dim)+' run '+command(literal(arg),resources,()=>bad(arg)));
        continue;
      }
      if(path(receiver)!==actor)return bad(stmt);
      if(!item&&op==='runCommand'){
        commands.push(command(literal(arg),resources,()=>bad(arg)));continue;
      }
      let action:PortableAction;
      if(op==='addExperience')action={op,value:positive(arg,10000)};
      else if(op==='sendMessage'||op==='addTag'||op==='removeTag'){
        const value=literal(arg);
        if(op==='sendMessage'?value.length>512:!/^[a-zA-Z0-9_.:-]{1,128}$/.test(value))return bad(arg);
        action={op,value};
      }else return bad(stmt);
      if(item){
        const existing=item.actions??=[];
        if(existing.length>=16)return bad(stmt);
        existing.push(action);
      }else if(op==='sendMessage')commands.push('tellraw @s '+JSON.stringify({text:action.value}));
      else if(op==='addExperience')commands.push('experience add @s '+action.value+' points');
      else commands.push('tag @s '+(op==='addTag'?'add ':'remove ')+action.value);
    }
    return commands;
  }
  for(const stmt of rest){
    if(!ts.isExpressionStatement(stmt)||!ts.isCallExpression(stmt.expression)||stmt.expression.questionDotToken)return bad(stmt);
    const name=path(stmt.expression.expression),args=stmt.expression.arguments,fn=args[0];
    if(!fn||!ts.isArrowFunction(fn)||fn.modifiers?.length||!ts.isBlock(fn.body)||!fn.body.statements.length)return bad(stmt);
    if(name==='system.runInterval'){
      if(!imports.has('system')||fn.parameters.length||args.length!==2)return bad(stmt);
      rules.push({event:'interval',ticks:positive(args[1],1728000),commands:actions(fn.body,'')});
      continue;
    }
    const event=name==='world.afterEvents.itemCompleteUse.subscribe'?'itemCompleteUse':
      name==='world.afterEvents.playerInteractWithBlock.subscribe'?'playerInteractWithBlock':
      name==='world.afterEvents.playerPlaceBlock.subscribe'?'playerPlaceBlock':bad(stmt);
    if(args.length!==1||fn.parameters.length!==1||!ts.isIdentifier(fn.parameters[0].name)||
      fn.parameters[0].initializer||fn.parameters[0].dotDotDotToken)return bad(fn);
    const param=fn.parameters[0].name.text;
    for(const branch of fn.body.statements){
      if(!ts.isIfStatement(branch)||branch.elseStatement||!ts.isBinaryExpression(branch.expression)||
        branch.expression.operatorToken.kind!==ts.SyntaxKind.EqualsEqualsEqualsToken||
        path(branch.expression.left)!==param+(event==='itemCompleteUse'?'.itemStack.typeId':'.block.typeId'))return bad(branch);
      const id=literal(branch.expression.right);
      if(event==='itemCompleteUse'){
        const item=items.get(id);
        if(!item?.food)return fail(event+' → '+id);
        const draft=pending.get(id)??{actions:item.actions?.slice()??[]};
        actions(branch.thenStatement,param+'.source',draft);
        pending.set(id,draft);
      }else{
        if(!resources.blocks.has(id)&&!/^minecraft:[a-z0-9_]+$/.test(id))return fail(event+' → '+id);
        rules.push({event,block:id,commands:actions(branch.thenStatement,param+'.player')});
      }
    }
  }
  for(const [id,draft] of pending)items.get(id)!.actions=draft.actions;
  return rules;
}
