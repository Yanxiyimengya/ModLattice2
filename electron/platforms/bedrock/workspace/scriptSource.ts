import ts from 'typescript';
import {readType,dependencies} from '../language/versions';
import {javaTypes,coreTypes} from '../../../application/scriptApi';
import {moduleAddress} from '../../../vfs/scripts';

export const emittedPath=(path:string)=>path.replace(/\.ts$/,'.js');
export const resolveScript=(path:string,spec:string)=>emittedPath(moduleAddress(path,spec));

// A closed, in-memory type host. No user tsconfig, plugins or module execution.
// Share the parsed declarations across scripts and all three target builds.
let sdk:ts.SourceFile|undefined;
function programFor(file:ts.SourceFile){
  if(!sdk){
    const selected=dependencies(JSON.stringify({dependencies:[{module_name:'@minecraft/server',version:'2.12.0'},{module_name:'@minecraft/server-ui',version:'2.4.0'}]}),
      {target:'1.26.70'},true).selected;
    const row=selected.get('@minecraft/server'),ui=selected.get('@minecraft/server-ui');
    if(!row||!ui)throw Error('Missing bundled @minecraft/server SDK');
    const lib="declare module '@minecraft/server' {\n"+readType(row)+"\n}\n"+coreTypes+"\n"+javaTypes+"\ndeclare module '@minecraft/server-ui' {\n"+readType(ui)+"\n}\ninterface Promise<T>{then<U>(cb:(v:T)=>U):Promise<U>;catch(cb:(error:unknown)=>unknown):Promise<T>;finally(cb:()=>void):Promise<T>}"+
      '\ninterface Array<T>{[n:number]:T;length:number;filter(f:(e:T)=>unknown):T[];forEach(f:(e:T)=>void):void;find(f:(e:T)=>unknown):T|undefined;map<U>(f:(e:T)=>U):U[]} interface ReadonlyArray<T> extends Array<T>{}';
    sdk=ts.createSourceFile('/api.d.ts',lib,ts.ScriptTarget.Latest,true);
  }
  const host:ts.CompilerHost={
    getSourceFile:p=>p==='/api.d.ts'?sdk:file,fileExists:p=>p==='/api.d.ts'||p==='/play.ts',
    getDefaultLibFileName:()=>'',writeFile:()=>{},getCurrentDirectory:()=>'/',
    getDirectories:()=>[],getCanonicalFileName:x=>x,useCaseSensitiveFileNames:()=>true,
    getNewLine:()=>'\n',readFile:()=>undefined,resolveModuleNames:names=>names.map(()=>undefined)
  };
  return ts.createProgram(['/api.d.ts','/play.ts'],{noLib:true,noResolve:true,types:[],noEmit:true,strictNullChecks:true},host);
}
// Share the same tree, diagnostics and symbol identities across module
// resolution, literal rules and VM lowering. No JS emission or execution.
export function parseScript(text:string,path:string,fail:(why:string)=>never){
  const file=ts.createSourceFile(path,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
  const program=programFor(file),diagnostic=program.getSyntacticDiagnostics(file)[0];
  const line=(n:ts.Node)=>file.getLineAndCharacterOfPosition(n.getStart(file)).line+1;
  if(diagnostic){
    const at=file.getLineAndCharacterOfPosition(diagnostic.start??0);
    fail('portable script L'+(at.line+1)+': TS'+diagnostic.code+' '+ts.flattenDiagnosticMessageText(diagnostic.messageText,' '));
  }
  const checker=program.getTypeChecker();
  const bindings=new Map<string,ts.ImportSpecifier>(),types=new Set<ts.ImportSpecifier>(),values=new Set<ts.ImportSpecifier>();
  for(const s of file.statements){
    if(!ts.isImportDeclaration(s))continue;
    const names=s.importClause?.namedBindings;
    if(names&&ts.isNamedImports(names))for(const b of names.elements)bindings.set(b.name.text,b);
  }
  function scan(n:ts.Node,inType=false){
    if(ts.isImportDeclaration(n))return;
    const type=inType||ts.isTypeNode(n)||ts.isInterfaceDeclaration(n);
    if(ts.isIdentifier(n)&&bindings.has(n.text)){
      const b=bindings.get(n.text)!;
      const symbol=ts.isShorthandPropertyAssignment(n.parent)?checker.getShorthandAssignmentValueSymbol(n.parent):checker.getSymbolAtLocation(n);
      if(symbol?.declarations?.includes(b))(type?types:values).add(b);
    }
    ts.forEachChild(n,c=>scan(c,type));
  }
  if(bindings.size&&path.endsWith('.ts'))scan(file);
  const erased=(b:ts.ImportSpecifier)=>b.isTypeOnly||types.has(b)&&!values.has(b);
  const typeOnly=(s:ts.ImportDeclaration)=>{
    const clause=s.importClause,names=clause?.namedBindings;
    return !!clause&&(clause.isTypeOnly||!clause.name&&!!names&&ts.isNamedImports(names)&&
      names.elements.length>0&&names.elements.every(erased));
  };
  return {file,line,checker,erased,typeOnly};
}
export type ParsedScript=ReturnType<typeof parseScript>;
