import ts from 'typescript';

type Binding={id:string;label:string;defaultKey:string};
type Message={id:string;version:number;direction:string;fields:Record<string,string>};
type Report=(node:ts.Node,reason:string)=>void;
const keyboard=/^key\.keyboard\.(?:[a-z0-9]|f(?:[1-9]|1\d|2[0-5])|space|up|down|left|right|tab|enter|backspace|home|end|insert|delete|page\.(?:up|down)|(?:left|right)\.(?:shift|alt|control))$/;

function object(value:ts.Expression|undefined){
  if(!value||!ts.isObjectLiteralExpression(value))return;
  const fields=new Map<string,ts.Expression>();
  for(const item of value.properties){
    if(!ts.isPropertyAssignment(item)||!(ts.isIdentifier(item.name)||ts.isStringLiteralLike(item.name))||fields.has(item.name.text))return;
    fields.set(item.name.text,item.initializer);
  }
  return fields;
}
const literal=(n?:ts.Expression)=>n&&ts.isStringLiteralLike(n)?n.text:'';

// Registration has to happen before joining a world. Only top-level literal
// declarations become manifest data. Never execute a project to discover them.
export function networkPlan(file:ts.SourceFile,report:Report){
  const keys:Binding[]=[],messages:Message[]=[],declarations=new Set<ts.Node>();
  let client=false,server:ts.Node|undefined;
  for(const stmt of file.statements){
    if(!ts.isImportDeclaration(stmt)||!ts.isStringLiteral(stmt.moduleSpecifier)||stmt.importClause?.isTypeOnly)continue;
    const spec=stmt.moduleSpecifier.text;
    const names=stmt.importClause?.namedBindings;
    if(!names||!ts.isNamedImports(names))continue;
    for(const b of names.elements){
      if(b.isTypeOnly)continue;
      if(spec==='@modlattice/java'&&(b.propertyName??b.name).text==='client')client=true;
      else if(spec.startsWith('@minecraft/')||spec==='@modlattice/java'||spec==='@modlattice/core')server=b;
    }
  }
  if(client&&server)report(server,'Keep client and server imports in separate scripts. Use import type for declarations.');
  function register(call:ts.CallExpression,key:string,owner:string){
    const binding=key==='registerKeyBinding';
    if(owner!==(binding?'JavaClient':'JavaServer')||client!==binding||!ts.isExpressionStatement(call.parent)||
      call.parent.parent!==file||call.arguments.length!==1)return report(call,key+' requires a top-level declaration on '+(binding?'client':'java'));
    const spec=object(call.arguments[0]);
    if(!spec)return report(call,'Expected a literal definition with unique fields');
    const id=literal(spec.get('id'));
    if(!/^[a-z][a-z0-9_.-]*:[a-z][a-z0-9_.-]*$/.test(id)||id.startsWith('minecraft:')||id.length>96)
      return report(call,'Expected a non-reserved lowercase namespace:name (up to 96 characters)');
    if((binding?keys:messages).some(v=>v.id===id))return report(call,'Duplicate declaration '+id);
    if(binding){
      const label=literal(spec.get('label')),defaultKey=literal(spec.get('defaultKey'));
      if(!label.trim()||label.length>80||/[\r\n]/.test(label))return report(call,'Expected a key label of 1 to 80 characters');
      if(!keyboard.test(defaultKey))return report(call,'Expected a supported keyboard key such as key.keyboard.g');
      keys.push({id,label,defaultKey});
    }else{
      const direction=literal(spec.get('direction')),version=spec.get('version');
      if(!['clientToServer','serverToClient','both'].includes(direction))return report(call,'Invalid message direction');
      if(!version||!ts.isNumericLiteral(version)||!Number.isInteger(+version.text)||+version.text<1||+version.text>65535)
        return report(call,'Expected an integer protocol version from 1 to 65535');
      const fields=object(spec.get('fields'));
      if(!fields||fields.size>16)return report(call,'Expected up to 16 unique message fields');
      const entries:[string,string][]=[];
      for(const [name,value] of fields){
        const type=literal(value);
        if(!/^[a-zA-Z][a-zA-Z0-9_]{0,47}$/.test(name)||!['boolean','string','number','integer'].includes(type))
          return report(value,'Invalid message field '+name+' (boolean, string, number or integer)');
        entries.push([name,type]);
      }
      messages.push({id,direction,version:+version.text,fields:Object.fromEntries(entries)});
    }
    declarations.add(call.parent);
  }
  return {client,keys,messages,register,declarations};
}

// Collect IDs from the current pack only when completing a string argument.
// Direction is relative to the calling end. Keep loader-only modules isolated.
export function networkNames(source:ts.SourceFile,offset:number,program:ts.Program,scopeOf:(file:ts.SourceFile)=>string|undefined){
  function at(node:ts.Node):ts.StringLiteralLike|undefined{
    if(offset<=node.pos||offset>=node.end)return;
    if(ts.isStringLiteralLike(node)&&offset>node.getStart(source))return node;
    return ts.forEachChild(node,at);
  }
  const name=at(source);
  if(!name||!ts.isCallExpression(name.parent)||!ts.isPropertyAccessExpression(name.parent.expression))return;
  const call=name.parent,access=name.parent.expression;
  const method=access.name.text,toClient=method==='sendToPlayer',key=method==='getKeyName'||method==='isKeyDown';
  if(!toClient&&!key&&method!=='sendToServer'||call.arguments[toClient?1:0]!==name)return;
  const checker=program.getTypeChecker();
  if(checker.getTypeAtLocation(access.expression).getSymbol()?.name!==(toClient?'JavaServer':'JavaClient'))return;
  const scope=scopeOf(source);
  if(!scope||scope==='common'||scope==='bedrock')return;
  const choices=new Map<string,string>();
  for(const other of program.getSourceFiles()){
    if(other.isDeclarationFile||!other.text.includes(key?'registerKeyBinding':'registerMessage'))continue;
    const target=scopeOf(other);
    if(!target||target==='common'||target==='bedrock'||scope!=='java'&&target!=='java'&&target!==scope)continue;
    const plan=networkPlan(other,()=>{});
    for(const stmt of other.statements){
      if(!ts.isExpressionStatement(stmt)||!ts.isCallExpression(stmt.expression))continue;
      const callee=stmt.expression.expression;
      if(!ts.isPropertyAccessExpression(callee)||callee.name.text!==(key?'registerKeyBinding':'registerMessage'))continue;
      plan.register(stmt.expression,callee.name.text,checker.getTypeAtLocation(callee.expression).getSymbol()?.name??'');
    }
    for(const b of plan.keys)choices.set(b.id,b.label+' · '+b.defaultKey);
    for(const m of plan.messages)if(m.direction==='both'||m.direction===(toClient?'serverToClient':'clientToServer'))
      choices.set(m.id,'v'+m.version+' · '+m.direction+' · '+Object.entries(m.fields).map(([k,v])=>k+': '+v).join(', '));
  }
  const start=name.getStart(source)+1;
  return {choices,span:{start,length:Math.max(0,name.end-start-1)}};
}
