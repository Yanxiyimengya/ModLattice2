import ts from 'typescript';

// Follow local bindings through plain JS helpers without evaluating user code.
// A bounded walk also handles cycles and preserves the literal's source line.
export function scriptBindings(file:ts.SourceFile,check:ts.TypeChecker){
  const calls=new Map<ts.Symbol,ts.CallExpression[]>();
  function index(node:ts.Node){
    if(ts.isCallExpression(node)&&ts.isIdentifier(node.expression)){
      const key=check.getSymbolAtLocation(node.expression);
      if(key){
        if(!calls.has(key))calls.set(key,[]);
        calls.get(key)!.push(node);
      }
    }
    ts.forEachChild(node,index);
  }
  index(file);
  function trace(start:ts.Expression,visit:(e:ts.Expression)=>void){
    const seen=new Set<ts.Expression>();
    function walk(e:ts.Expression|undefined){
      if(!e||seen.has(e)||seen.size>=128)return;
      seen.add(e);
      visit(e);
      if(ts.isConditionalExpression(e)){walk(e.whenTrue);walk(e.whenFalse);return;}
      if(ts.isParenthesizedExpression(e)||ts.isAsExpression(e)||ts.isNonNullExpression(e))return walk(e.expression);
      if(!ts.isIdentifier(e)&&!ts.isPropertyAccessExpression(e))return;
      const d=check.getSymbolAtLocation(e)?.valueDeclaration;
      if(!d||d.getSourceFile()!==file)return;
      if(ts.isPropertyAssignment(d)||ts.isVariableDeclaration(d)&&ts.isVariableDeclarationList(d.parent)&&d.parent.flags&ts.NodeFlags.Const)
        walk(d.initializer);
      if(ts.isParameter(d)){
        const fn=d.parent;
        const name=ts.isFunctionDeclaration(fn)?fn.name:ts.isVariableDeclaration(fn.parent)?fn.parent.name:undefined;
        const symbol=name&&check.getSymbolAtLocation(name);
        if(!symbol)return;
        const i=fn.parameters.indexOf(d);
        for(const call of calls.get(symbol)??[]){
          if(seen.size>=128)break;
          walk(call.arguments[i]);
        }
      }
    }
    walk(start);
  }
  function owner(e:ts.Expression){
    const type=check.getNonNullableType(check.getTypeAtLocation(e));
    if(!(type.flags&ts.TypeFlags.Any))return type.getSymbol()?.name??'';
    let inferred='';
    trace(e,x=>{
      if(ts.isIdentifier(x)){
        const decl=check.getSymbolAtLocation(x)?.valueDeclaration;
        const loop=decl&&ts.isVariableDeclaration(decl)?decl.parent.parent:undefined;
        if(loop&&ts.isForOfStatement(loop)&&ts.isCallExpression(loop.expression)&&ts.isPropertyAccessExpression(loop.expression.expression)){
          const method=loop.expression.expression.name.text;
          if(method==='getEntities'||method==='getPlayers')inferred=method==='getPlayers'?'Player':'Entity';
        }
      }
      if(ts.isElementAccessExpression(x))trace(x.expression,list=>{
        if(ts.isCallExpression(list)&&ts.isPropertyAccessExpression(list.expression)&&list.expression.name.text==='getComponents')inferred='EntityComponent';
      });
      const name=check.getNonNullableType(check.getTypeAtLocation(x)).getSymbol()?.name;
      if(name)inferred=name;
    });
    return inferred;
  }
  function gameObject(e:ts.Expression){
    const type=owner(e);
    return !type||type==='Player'||type==='Entity'||type==='Dimension';
  }
  return {owner,trace,gameObject};
}
