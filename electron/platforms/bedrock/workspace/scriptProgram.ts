import type {JavaVersion} from '../../../application/itemTargets';
import ts from 'typescript';
import {allowedMethods,globals,uiImports,scriptMarker,guardTypes,serverModule} from '../../../application/scriptApi';
import {parseScript,resolveScript,type ParsedScript} from './scriptSource';
import {checkEncoding,instruction,type Instruction as NodeCode} from './scriptEncoding';
import {lowerFlow} from './scriptFlow';
import {validateBridge} from './scriptValidation';

// Lower the portable JS subset to data. Never execute project source in Electron.
export function scriptProgram(source:string|ParsedScript,path:string,fail:(why:string)=>never,loader?:string,modules?:ReadonlyMap<string,ReadonlySet<string>>,projectScope?:string,mc?:JavaVersion,particles?:Set<string>){
  const parsed=typeof source==='string'?parseScript(source,path,fail):source;
  const {file,line}=parsed;
  const bad=(n:ts.Node,reason?:string):never=>fail('portable script L'+line(n)+': '+
    (reason??'unsupported '+ts.SyntaxKind[n.kind]+' '+n.getText(file).split('\n',1)[0].slice(0,68)));
  const scope=projectScope??scriptMarker(file.text);
  const {guards,network}=validateBridge(file,bad,parsed.checker,false,mc,scope,particles);
  const exported:string[]=[];
  let count=0;
  let mode='sync';
  function code(n:ts.Node):NodeCode {
    if(++count>40000)return bad(n,'script exceeds 40000 nodes');
    const at=line(n),op=(tag:string,...args:NodeCode)=>instruction(at,tag,...args);
    if(network.declarations.has(n))return op('none');
    if(ts.isSourceFile(n)||ts.isBlock(n)){
      // Resolve hoisting once. No pre-scan or redundant vars framing per VM callback.
      const defs:NodeCode[]=[],body:NodeCode[]=[];
      for(const stmt of n.statements){
        const row=code(stmt);
        if(row[0]==='def')defs.push(row);
        else if(row[0]==='vars')body.push(...row.slice(2) as NodeCode[]);
        else if(row[0]!=='none')body.push(row);
      }
      return op('block',...defs,...body);
    }
    if(ts.isImportDeclaration(n)){
      if(!ts.isStringLiteral(n.moduleSpecifier)||n.importClause?.name)return bad(n);
      if(parsed.typeOnly(n))return op('none');
      const module=n.moduleSpecifier.text;
      const local=module.startsWith('.')||module.startsWith('/')?resolveScript(path,module):'';
      const names=n.importClause?.namedBindings;
      if(!names&&local&&modules?.has(local))return op('none');
      if(!names||!ts.isNamedImports(names))return bad(n);
      return op('vars',...names.elements.filter(b=>!parsed.erased(b)).map(b=>{
        const id=(b.propertyName??b.name).text;
        if(local){
          if(!modules?.get(local)?.has(id))return bad(b);
          return op('let',b.name.text,op('import',local,id));
        }
        if(module==='@modlattice/core'&&id==='blockEntities'){
          if(network.client)return bad(b);
          return op('let',b.name.text,op('id','#blockEntities'));
        }else if(module==='@modlattice/java'){
          if(!scope||scope==='common'||scope==='bedrock')return bad(b,'@modlattice/java requires a Java-only script');
          if(id!==(network.client?'client':'java'))return bad(b);
        }else if(module==='@minecraft/server-ui'){
          if(!uiImports.includes(id))return bad(b);
        }else if(serverModule(module)&&guardTypes.has(id))return op('none');
        else if(!serverModule(module)||!globals.has(id))
          return fail('portable script L'+line(b)+': unavailable runtime import '+module+'.'+id+' (use import type for types)');
        return op('let',b.name.text,op('id',module==='@modlattice/java'?'#'+id:id));
      }));
    }
    if(ts.canHaveModifiers(n)&&ts.getModifiers(n)?.some(m=>m.kind===ts.SyntaxKind.ExportKeyword)){
      if(ts.isFunctionDeclaration(n)&&n.name)exported.push(n.name.text);
      if(ts.isVariableStatement(n)){
        if(!(n.declarationList.flags&ts.NodeFlags.Const))return bad(n);
        for(const d of n.declarationList.declarations)if(ts.isIdentifier(d.name))exported.push(d.name.text);else return bad(d);
      }
    }
    if(ts.isEmptyStatement(n)||ts.isInterfaceDeclaration(n)||ts.isTypeAliasDeclaration(n))return op('none');
    if(ts.isExpressionStatement(n)||ts.isParenthesizedExpression(n)||ts.isAsExpression(n)||ts.isNonNullExpression(n)||
      ts.isSatisfiesExpression(n)||ts.isTypeAssertionExpression(n))return code(n.expression);
    if(ts.isTypeOfExpression(n)||ts.isVoidExpression(n))return op('unary',ts.isTypeOfExpression(n)?'typeof':'void',code(n.expression),false);
    if(ts.isVariableStatement(n))return code(n.declarationList);
    if(ts.isVariableDeclarationList(n))return op('vars',...n.declarations.map(code));
    if(ts.isVariableDeclaration(n)&&ts.isObjectBindingPattern(n.name)&&n.initializer){
      const temp='#'+count;
      return op('vars',op('let',temp,code(n.initializer)),...n.name.elements.map(p=>{
        if(!ts.isIdentifier(p.name)||p.dotDotDotToken||p.initializer||p.propertyName&&ts.isComputedPropertyName(p.propertyName))return bad(p);
        return op('let',p.name.text,op('get',op('id',temp),p.propertyName?.text??p.name.text));
      }));
    }
    if(ts.isVariableDeclaration(n)&&ts.isIdentifier(n.name))return op('let',n.name.text,n.initializer?code(n.initializer):op('none'));
    if(ts.isFunctionDeclaration(n)||ts.isFunctionExpression(n)||ts.isArrowFunction(n)){
      const async=n.modifiers?.some(m=>m.kind===ts.SyntaxKind.AsyncKeyword);
      if(!n.body||n.asteriskToken&&async)return bad(n);
      const old=mode,kind=async?'async':n.asteriskToken?'generator':'sync';
      mode=kind;
      const unpack=n.parameters.some(p=>!ts.isIdentifier(p.name));
      const bindings:NodeCode[]=[];
      const args=n.parameters.map((p,i)=>{
        if(p.dotDotDotToken)return bad(p);
        if(!unpack&&ts.isIdentifier(p.name))
          return p.initializer?instruction(line(p),'param',p.name.text,code(p.initializer)):p.name.text;
        // Bind left to right in the same scope. A later default may reference
        // an earlier destructured field, and each getter must run only once.
        const name='#arg'+i;
        const bind=(id:string,expr:NodeCode,init?:ts.Expression)=>{
          bindings.push(instruction(line(p),'let',id,expr));
          if(init)bindings.push(op('if',op('binary','===',op('id',id),op('none')),
            op('binary','=',op('id',id),code(init)),op('none')));
        };
        if(ts.isIdentifier(p.name))bind(p.name.text,op('id',name),p.initializer);
        else{
          if(p.initializer)bind(name,op('id',name),p.initializer);
          const array=ts.isArrayBindingPattern(p.name);
          p.name.elements.forEach((field,j)=>{
            if(ts.isOmittedExpression(field))return;
            if(!ts.isIdentifier(field.name)||field.dotDotDotToken||
                field.propertyName&&ts.isComputedPropertyName(field.propertyName))return bad(field);
            const key=array?String(j):field.propertyName?.text??field.name.text;
            bind(field.name.text,op('get',op('id',name),key),field.initializer);
          });
        }
        return name;
      });
      const statements=ts.isBlock(n.body)?code(n.body):op('return',code(n.body));
      const body=unpack?op('vars',...bindings,statements):statements;
      mode=old;
      const tag=ts.isFunctionDeclaration(n)?'def':'fn';
      return kind==='sync'?op(tag,n.name?.text??'',args,body):op(tag,n.name?.text??'',args,lowerFlow(body,fail),kind);
    }
    if(ts.isAwaitExpression(n))return mode==='async'?op('wait',code(n.expression)):bad(n);
    if(ts.isYieldExpression(n))return mode==='generator'&&!n.asteriskToken&&ts.isExpressionStatement(n.parent)?
      op('yield',n.expression?code(n.expression):op('none')):bad(n);
    if(ts.isThrowStatement(n))return op('throw',code(n.expression));
    if(ts.isIdentifier(n)&&['eval','Function','require','process','globalThis','Java'].includes(n.text))return bad(n);
    if(ts.isIdentifier(n))return op('id',n.text);
    if(ts.isNumericLiteral(n))return Number.isFinite(Number(n.text))?op('lit',Number(n.text)):bad(n,'non-finite numeric literal');
    if(ts.isTemplateExpression(n)){
      let text=op('lit',n.head.text);
      for(const span of n.templateSpans)text=op('binary','+',op('binary','+',text,code(span.expression)),op('lit',span.literal.text));
      return text;
    }
    if(ts.isStringLiteralLike(n))return op('lit',n.text);
    if(n.kind===ts.SyntaxKind.TrueKeyword||n.kind===ts.SyntaxKind.FalseKeyword)return op('lit',n.kind===ts.SyntaxKind.TrueKeyword);
    if(n.kind===ts.SyntaxKind.NullKeyword)return op('null');
    if(ts.isObjectLiteralExpression(n))return op('obj',...n.properties.map(p=>{
      if(ts.isShorthandPropertyAssignment(p))return op('pair',p.name.text,code(p.name));
      if(!ts.isPropertyAssignment(p)||ts.isComputedPropertyName(p.name))return bad(p);
      return op('pair',p.name.text,code(p.initializer));
    }));
    if(ts.isArrayLiteralExpression(n))return op('array',...n.elements.map(code));
    if(ts.isPropertyAccessExpression(n)||ts.isElementAccessExpression(n)){
      const key=ts.isPropertyAccessExpression(n)?n.name.text:ts.isStringLiteralLike(n.argumentExpression)?n.argumentExpression.text:code(n.argumentExpression);
      return op(ts.isOptionalChain(n)?'optional':'get',code(n.expression),key);
    }
    if(ts.isNewExpression(n)||ts.isCallExpression(n)){
      const target=n.expression;
      if(ts.isCallExpression(n)&&ts.isPropertyAccessExpression(target)&&target.name.text==='test'&&
          ts.isRegularExpressionLiteral(target.expression)&&n.arguments.length===1){
        // Bounded literal alternatives only. Do not run arbitrary JS patterns
        // through a backtracking Java regex engine on the game thread.
        const match=/^\/(.{1,2048})\/(i?)$/.exec(target.expression.text);
        const words=match?.[1]?.split('|');
        if(!words||words.length>64||!words.every(word=>/^\^?[a-zA-Z0-9_ :/-]+\$?$/.test(word)))
          return bad(n,'Use up to 64 literal alternatives in /word|prefix|end$/.test(text). Optional flag i.');
        return op('testWords',code(n.arguments[0]!),!!match?.[2],...words.map(w=>match?.[2]?w.toLowerCase():w));
      }
      const method=ts.isPropertyAccessExpression(target)?target.name.text:
        ts.isElementAccessExpression(target)&&ts.isStringLiteralLike(target.argumentExpression)?target.argumentExpression.text:undefined;
      if(method!==undefined&&!allowedMethods.has(method))return bad(n);
      return op(ts.isOptionalChain(n)?'optionalCall':'call',code(n.expression),...(n.arguments??[]).map(code));
    }
    if(ts.isSwitchStatement(n))return op('switch',code(n.expression),...n.caseBlock.clauses.map(c=>
      instruction(line(c),ts.isCaseClause(c)?'case':'default',ts.isCaseClause(c)?code(c.expression):op('none'),
        op('vars',...c.statements.map(code)))));
    if(ts.isIfStatement(n))return op('if',code(n.expression),code(n.thenStatement),n.elseStatement?code(n.elseStatement):op('none'));
    if(ts.isConditionalExpression(n))return op('if',code(n.condition),code(n.whenTrue),code(n.whenFalse));
    if(ts.isBinaryExpression(n)){
      if(n.operatorToken.kind===ts.SyntaxKind.InstanceOfKeyword){
        const guard=guards.get(n.pos);
        return guard?op('is',guard,code(n.left)):bad(n);
      }
      const token=n.operatorToken.getText(file);
      if(!['+','-','*','/','%','**','===','!==','<','>','<=','>=','&&','||','??','=','+=','-=','*=','/=','%='].includes(token))return bad(n);
      return op('binary',token,code(n.left),code(n.right));
    }
    if(ts.isPrefixUnaryExpression(n)||ts.isPostfixUnaryExpression(n)){
      const token=ts.tokenToString(n.operator);
      if(!token||!['+','-','!','++','--'].includes(token))return bad(n);
      return op('unary',token,code(n.operand),ts.isPostfixUnaryExpression(n));
    }
    if(ts.isForOfStatement(n)&&ts.isVariableDeclarationList(n.initializer)&&!n.awaitModifier){
      const name=n.initializer.declarations[0].name,items=op('iter',code(n.expression));
      if(ts.isIdentifier(name))return op('each',name.text,items,code(n.statement));
      if(ts.isArrayBindingPattern(name)){
        const row='#row'+count;
        const fields=name.elements.map((p,i)=>ts.isOmittedExpression(p)?op('none'):
          ts.isIdentifier(p.name)&&!p.initializer&&!p.dotDotDotToken?
            op('let',p.name.text,op('get',op('id',row),String(i))):bad(p));
        return op('each',row,items,op('block',...fields,code(n.statement)));
      }
    }
    if(ts.isForStatement(n)||ts.isWhileStatement(n)){
      const loop=ts.isForStatement(n)?n:undefined;
      return op('for',loop?.initializer?code(loop.initializer):op('none'),ts.isWhileStatement(n)?code(n.expression):n.condition?code(n.condition):op('lit',true),
        loop?.incrementor?code(loop.incrementor):op('none'),code(n.statement),
        !!(loop?.initializer&&ts.isVariableDeclarationList(loop.initializer)&&loop.initializer.flags&ts.NodeFlags.Let));
    }
    if(ts.isTryStatement(n)&&n.catchClause&&!n.finallyBlock)return op('try',code(n.tryBlock),n.catchClause.variableDeclaration?.name.getText(file)??'',code(n.catchClause.block));
    if(ts.isReturnStatement(n))return op('return',n.expression?code(n.expression):op('none'));
    if(ts.isBreakStatement(n)||ts.isContinueStatement(n))return n.label?bad(n):op(ts.isBreakStatement(n)?'break':'continue');
    return bad(n);
  }
  const body=code(file);
  for(const key of exported)body.push(instruction(1,'export',key));
  checkEncoding(body,fail);
  return {path,body,exports:exported,loader,...network.client?{client:true}:{},
    ...network.keys.length?{keys:network.keys}:{},...network.messages.length?{messages:network.messages}:{}};
}
