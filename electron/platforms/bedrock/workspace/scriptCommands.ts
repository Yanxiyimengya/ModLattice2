import ts from 'typescript';

const id=/^[a-z][a-z0-9_.-]*:[a-z][a-z0-9_.-]*$/;
const member=(node:ts.ObjectLiteralExpression,key:string)=>{
  for(const p of node.properties)if(ts.isPropertyAssignment(p)&&
    (ts.isIdentifier(p.name)||ts.isStringLiteralLike(p.name))&&p.name.text===key)return p.initializer;
};
function enumParameter(node:ts.ObjectLiteralExpression,checker:ts.TypeChecker){
  const type=member(node,'type');
  if(!type)return;
  const value=checker.getTypeAtLocation(type);
  if(value.isStringLiteral())return value.value==='Enum';
}

// Check only facts known at this call. Computed values and registrations in
// other modules are validated by the registry when the server starts.
export function validateRegistration(call:ts.CallExpression,key:string,checker:ts.TypeChecker,report:(n:ts.Node,reason:string)=>void){
  const [spec,callback]=call.arguments;
  if(call.arguments.some(ts.isSpreadElement))return;
  if(!spec||!callback)return report(call,key+' expects two arguments');
  function validateId(node?:ts.Expression){
    if(node&&ts.isStringLiteralLike(node)&&(!id.test(node.text)||node.text.length>96||node.text.startsWith('minecraft:')))
      report(node,'Expected a lowercase namespace:name outside minecraft: (up to 96 characters)');
  }
  if(key==='registerEnum'){
    validateId(spec);
    if(!ts.isArrayLiteralExpression(callback))return;
    const values=new Set<string>();
    if(!callback.elements.length||callback.elements.length>128&&!callback.elements.some(ts.isSpreadElement))
      report(callback,'Expected 1 to 128 enum values');
    for(const v of callback.elements)if(ts.isStringLiteralLike(v)){
      if(!/^[a-zA-Z0-9_.+-]{1,64}$/.test(v.text)||values.has(v.text))report(v,'Invalid or duplicate enum value');
      values.add(v.text);
    }
    return;
  }
  if(key!=='registerCommand')return;
  if((ts.isArrowFunction(callback)||ts.isFunctionExpression(callback))&&
    (callback.asteriskToken||callback.modifiers?.some(m=>m.kind===ts.SyntaxKind.AsyncKeyword)))
    report(callback,'Command handlers must be synchronous. Use system.run for writes.');
  if(!ts.isObjectLiteralExpression(spec))return;
  validateId(member(spec,'name'));
  const description=member(spec,'description');
  if(description&&ts.isStringLiteralLike(description)&&(!description.text.trim()||description.text.length>512))
    report(description,'Expected a nonempty description of at most 512 characters');
  const names=new Set<string>();
  let count=0;
  for(const k of ['mandatoryParameters','optionalParameters']){
    const list=member(spec,k);
    if(!list||!ts.isArrayLiteralExpression(list))continue;
    for(const p of list.elements){
      if(ts.isSpreadElement(p))continue;
      if(++count===9)report(p,'Java commands support up to 8 parameters');
      if(!ts.isObjectLiteralExpression(p))continue;
      const name=member(p,'name');
      if(!name||!ts.isStringLiteralLike(name))continue;
      if(names.has(name.text))report(name,'Duplicate parameter '+name.text);
      names.add(name.text);
      const isEnum=enumParameter(p,checker);
      if(isEnum)validateId(name);
      if(isEnum===false&&!/^[a-zA-Z_][a-zA-Z0-9_.-]{0,63}$/.test(name.text))
        report(name,'Invalid command parameter name');
    }
  }
}

// The SDK declares the enum ID as a string. Recover the finite list from
// preceding registerEnum calls, including aliased registries and imports.
export function enumNames(source:ts.SourceFile,offset:number,checker:ts.TypeChecker){
  function at(node:ts.Node):ts.StringLiteralLike|undefined{
    if(offset<=node.pos||offset>=node.end)return;
    if(ts.isStringLiteralLike(node)&&offset>node.getStart(source)){
      const p=node.parent;
      if(!ts.isPropertyAssignment(p)||!ts.isObjectLiteralExpression(p.parent)||member(p.parent,'name')!==node)return;
      if(checker.getContextualType(p.parent)?.getSymbol()?.name==='CustomCommandParameter'&&enumParameter(p.parent,checker))
        return node;
    }
    return ts.forEachChild(node,at);
  }
  const name=at(source);
  if(!name)return;
  const ids=new Set<string>(),before=name.pos;
  function collect(node:ts.Node){
    if(node.pos>=before)return;
    if(ts.isCallExpression(node)&&ts.isPropertyAccessExpression(node.expression)&&node.expression.name.text==='registerEnum'&&
      checker.getTypeAtLocation(node.expression.expression).getSymbol()?.name==='CustomCommandRegistry'){
      const first=node.arguments[0];
      if(first&&ts.isStringLiteralLike(first))ids.add(first.text);
    }
    ts.forEachChild(node,collect);
  }
  collect(source);
  const start=name.getStart(source)+1;
  const closed=source.text[name.end-1]===source.text[start-1];
  return {ids,span:{start,length:Math.max(0,name.end-start-Number(closed))}};
}
