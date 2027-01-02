import { posix } from 'node:path';
import ts from 'typescript';
import { failure } from '../i18n';
import { validPath } from './filesystem';

export function scriptSpecifier(spec:string) {
  return spec.startsWith('/scripts/')&&validPath(spec)&&/\.[jt]s$/.test(spec);
}

// The compiler receives the adapter's source address, including its mount.
export function moduleAddress(from:string,spec:string){
  if(!spec.startsWith('/'))return posix.join(posix.dirname(from),spec);
  const marker=('/'+from).indexOf('/scripts/');
  if(marker<0||!scriptSpecifier(spec))throw failure('errors.relative');
  return from.slice(0,marker)+spec.slice(1);
}

/** Emission only. Keep editor source, string literals, comments and offsets
 * intact. The native JS loader understands relative runtime imports. */
export function emitImports(source:string,from:string,exists:(output:string)=>boolean){
  if(!source.includes('/scripts/'))return source;
  const file=ts.createSourceFile(from,source,ts.ScriptTarget.Latest,true);
  const edits:{start:number;end:number;value:string}[]=[];
  function visit(node:ts.Node){
    const ref=ts.isImportDeclaration(node)||ts.isExportDeclaration(node)?node.moduleSpecifier:
      ts.isCallExpression(node)&&node.expression.kind===ts.SyntaxKind.ImportKeyword?node.arguments[0]:undefined;
    if(ref&&ts.isStringLiteral(ref)&&ref.text.startsWith('/scripts/')){
      const path=moduleAddress(from,ref.text).replace(/\.ts$/,'.js');
      if(!exists(path))throw failure('errors.file',{path:ref.text,reason:'Missing module'});
      const rel=posix.relative(posix.dirname(from),path);
      edits.push({start:ref.getStart(file),end:ref.end,value:JSON.stringify(rel.startsWith('.')?rel:'./'+rel)});
    }
    ts.forEachChild(node,visit);
  }
  visit(file);
  for(const {start,end,value} of edits.reverse())source=source.slice(0,start)+value+source.slice(end);
  return source;
}
