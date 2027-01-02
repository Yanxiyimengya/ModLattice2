import {scriptPreview} from '../workspace/declarations';
import { failure } from '../../../i18n';
import { projectFile, readDisk } from '../../../files';
import { targetContext, type Target } from './target';
import type { ProjectInfo } from '../../../api';

export async function scriptImports(source:string){
  if(typeof source!=='string'||Buffer.byteLength(source)>4*1024*1024)throw failure('studio.scriptSize');
  if(!source.includes('@minecraft/')&&!source.includes('@modlattice/core'))return [];
  const ts=await import('typescript');
  const names=new Set<string>();
  const visit=(node:import('typescript').Node)=>{
    const value=ts.isImportDeclaration(node)||ts.isExportDeclaration(node)?node.moduleSpecifier:
      ts.isCallExpression(node)&&(node.expression.kind===ts.SyntaxKind.ImportKeyword||
      ts.isIdentifier(node.expression)&&node.expression.text==='require')?node.arguments[0]:undefined;
    if(value&&ts.isStringLiteralLike(value)&&(value.text==='@modlattice/core'||/^@minecraft\/[\w-]+$/.test(value.text)))names.add(value.text);
    ts.forEachChild(node,visit);
  };
  visit(ts.createSourceFile('draft.ts',source,ts.ScriptTarget.Latest));
  return [...names];
}

const entry = /^scripts\/main\.(?:js|ts)$/;
export async function validateScripts(target:Target, manifest:string, sources:Map<string,string>, hasMain=false,
  report?:(path:string,issue:{line:number;message:string})=>void,scopes?:ReadonlyMap<string,string>) {
  if (!targetContext(target).known || ![...sources.values()].some(s=>s.includes('@minecraft/')||s.includes('@modlattice/core'))) return;
  // Lazy-load the same offline compiler host as the language server. No npm or project plugins.
  const { Scripts } = await import('../language/scripts');
  const { dependencies } = await import('../language/versions');
  const { TextDocument } = await import('vscode-languageserver-textdocument');
  const selection = dependencies(manifest,{target:target.version,platform:target.platform,experiments:target.experiments},hasMain);
  const docs = new Map([...sources].map(([file,text])=>['/pack/'+file,
    TextDocument.create('/pack/'+file,file.endsWith('.ts')?'typescript':'javascript',1,text)] as const));
  const program = new Scripts('/pack',selection,docs,scopes);
  try {
    for (const file of docs.keys()) {
      const issue=program.apiError(file);
      if (!issue) continue;
      const path=file.slice('/pack/'.length);
      if (report) report(path,issue);
      else throw failure('errors.file',{path:path+':'+issue.line,reason:issue.message});
    }
  } finally { program.dispose(); }
}
export async function validateScriptEdit(project:ProjectInfo, bp:string, relative:string, source:string,scopes?:ReadonlyMap<string,string>) {
  if (!source.includes('@minecraft/')&&!source.includes('@modlattice/core')) return;
  if(project.generatedPacks){
    const sources=new Map([[relative,source]]);
    return validateScripts(project,scriptPreview(project,sources),sources,true,undefined,scopes);
  }
  const manifest=await readDisk(await projectFile(project.path,bp+'manifest.json'));
  const main = async (name:string) => {
    try { await readDisk(await projectFile(project.path,bp+'scripts/'+name)); return true; }
    catch { return false; }
  };
  const hasMain = entry.test(relative) || await main('main.ts') || await main('main.js');
  await validateScripts(project,manifest.content,new Map([[relative,source]]),hasMain,undefined,scopes);
}
