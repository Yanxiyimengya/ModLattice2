import ts from 'typescript';
import {bytes,type Dict} from '../../../../agent/core/data';

// Facts about syntax, never claims about game behavior. Do not evaluate
// expressions, expose literal values, or infer the size of a dynamic list.
export function scriptStructure(file:ts.SourceFile):Dict|undefined {
  const arrays:Dict[]=[],subscriptions:Dict[]=[];
  let functions=0,partial=false;
  const line=(offset:number)=>file.getLineAndCharacterOfPosition(offset).line+1;
  const span=(node:ts.Node)=>({line:line(node.getStart(file)),endLine:line(node.getEnd())});
  function inspectArray(name:string,node:ts.ArrayLiteralExpression){
    if(arrays.length>=12||name.length>80){partial=true;return;}
    const ids=new Set<string>();
    let known=0,dynamic=false;
    for(const item of node.elements){
      if(ts.isSpreadElement(item)||ts.isOmittedExpression(item)){dynamic=true;continue;}
      if(!ts.isObjectLiteralExpression(item))continue;
      const fields=item.properties.filter(p=>ts.isSpreadAssignment(p)||ts.isComputedPropertyName(p.name)||
        (ts.isIdentifier(p.name)||ts.isStringLiteral(p.name))&&p.name.text==='id');
      const id=fields[0];
      if(fields.length===1&&id&&ts.isPropertyAssignment(id)&&ts.isStringLiteralLike(id.initializer)){
        known++;
        ids.add(id.initializer.text);
      }
    }
    arrays.push({name,...span(node),...(dynamic?{dynamic:true}:{literalCount:node.elements.length}),
      ...(known?{literalIds:known,distinctIds:ids.size}:{})});
  }
  for(const statement of file.statements){
    if(ts.isFunctionDeclaration(statement)&&statement.body)functions++;
    if(ts.isVariableStatement(statement))for(const decl of statement.declarationList.declarations){
      if(!ts.isIdentifier(decl.name)||!decl.initializer)continue;
      let init=decl.initializer;
      while(ts.isAsExpression(init)||ts.isSatisfiesExpression(init)||ts.isParenthesizedExpression(init))init=init.expression;
      if(ts.isArrayLiteralExpression(init))inspectArray(decl.name.text,init);
      if(ts.isArrowFunction(init)||ts.isFunctionExpression(init))functions++;
    }
    if(!ts.isExpressionStatement(statement)||!ts.isCallExpression(statement.expression))continue;
    const callee=statement.expression.expression;
    if(!ts.isPropertyAccessExpression(callee)||callee.name.text!=='subscribe')continue;
    const event=callee.expression.getText(file);
    if(subscriptions.length>=16||event.length>120||!/^[$\w]+(?:\.[$\w]+)+$/.test(event)){partial=true;continue;}
    subscriptions.push({event,...span(statement)});
  }
  // Syntactic call sites are review leads, not proof of execution or ownership.
  // Walk iteratively so that deeply nested expressions do not grow the JS stack.
  const methods=new Set(['getState','getAllStates','withState','setPermutation','getDynamicProperty','setDynamicProperty']);
  const sites=new Map<string,{method:string;count:number;lines:number[]}>();
  const pending:ts.Node[]=[file];
  let emptyCatches=0;
  while(pending.length){
    const node=pending.pop()!;
    if(ts.isCatchClause(node)&&node.block.statements.length===0)emptyCatches++;
    if(ts.isCallExpression(node)&&ts.isPropertyAccessExpression(node.expression)){
      const method=node.expression.name.text;
      if(methods.has(method)){
        const fact=sites.get(method)??{method,count:0,lines:[] as number[]};
        fact.count++;
        if(fact.lines.length<4)fact.lines.push(line(node.getStart(file)));
        sites.set(method,fact);
      }
    }
    ts.forEachChild(node,child=>{pending.push(child);});
  }
  return arrays.length||subscriptions.length||sites.size||emptyCatches||partial?
    {functions,arrays,subscriptions,...(sites.size?{methodSites:[...sites.values()]}:{}),
      ...(emptyCatches?{emptyCatches}:{}),...(partial?{partial:true}:{})}:undefined;
}

export function structureReport(){
  const files:Dict[]=[];
  let remaining=6000,partial=false;
  return {
    include(path:string,source:ts.SourceFile|undefined){
      if(!source||files.length>=8){partial=true;return;}
      const facts=scriptStructure(source);
      if(!facts)return;
      const row={path,...facts};
      const size=bytes(JSON.stringify(row));
      if(size>remaining){partial=true;return;}
      files.push(row);remaining-=size;
    },
    summary():Dict{
      return files.length||partial?{staticStructure:{scope:'top-level declarations and syntactic call sites',files,partial}}:{};
    }
  };
}
