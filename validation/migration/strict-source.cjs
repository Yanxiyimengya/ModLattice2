'use strict'
// Separate source gate for handwritten TypeScript and worklets. It complements --strict,
// which otherwise deliberately allows explicit any and suppression comments.
const fs=require('node:fs')
const path=require('node:path')
const ts=require('typescript')
const {parse}=require('vue/compiler-sfc')
const base=path.resolve(__dirname,'../..')
const ignored=new Set(['dist','dist-electron','releases','vendor','node_modules','coverage'])
const files=['vite.config.ts']
function walk(folder) {
  for (const row of fs.readdirSync(path.join(base,folder),{withFileTypes:true})) {
    if (row.name.startsWith('.') || ignored.has(row.name)) continue
    const file=folder+'/'+row.name
    if (row.isDirectory()) walk(file)
    else if (/\.(?:[cm]?tsx?|vue)$/.test(file) || /^(?:src|electron)\/.*\.js$/.test(file)) files.push(file)
  }
}
for(const key of ['electron','src','scripts','validation']) walk(key)
const errors=[], annotations={}, totals={}
function inspect(file,source,offset) {
  const kind=file.endsWith('.js')?ts.ScriptKind.JS:file.endsWith('.tsx')?ts.ScriptKind.TSX:ts.ScriptKind.TS
  const ast=ts.createSourceFile(file,source,ts.ScriptTarget.ESNext,true,kind)
  function report(node,message) {
    errors.push({file,line:offset+ast.getLineAndCharacterOfPosition(node.getStart()).line+1,message})
  }
  for (const diagnostic of ast.parseDiagnostics) errors.push({file,
    line:offset+ast.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line+1,
    message:ts.flattenDiagnosticMessageText(diagnostic.messageText,' ')})
  function visit(node) {
    if (node.kind===ts.SyntaxKind.AnyKeyword) {
      report(node,'explicit any')
      annotations[file]=(annotations[file]??0)+1
    }
    if (kind===ts.ScriptKind.JS) {
      for(const doc of node.jsDoc??[]) visit(doc)
      if(node.kind===ts.SyntaxKind.JSDocAllType||node.kind===ts.SyntaxKind.JSDocUnknownType)report(node,'untyped JSDoc')
    }
    ts.forEachChild(node,visit)
  }
  visit(ast)
}
for (const file of files.sort()) {
  const text=fs.readFileSync(path.join(base,file),'utf8')
  const group=file.split('/')[0]
  totals[group]=(totals[group]??0)+1
  for(const match of text.matchAll(/@(?:ts-(?:ignore|nocheck|expect-error)|vue-(?:ignore|skip|expect-error))\b/g))
    errors.push({file,line:text.slice(0,match.index).split('\n').length,message:match[0]})
  if (!file.endsWith('.vue')) {inspect(file,text,0);continue}
  const parsed=parse(text,{filename:file,sourceMap:false})
  for (const e of parsed.errors) errors.push({file,message:String(e)})
  for (const part of [parsed.descriptor.scriptSetup,parsed.descriptor.script]) if (part) {
    if (part.lang!=='ts') errors.push({file,message:'untagged or non-TypeScript script'})
    inspect(file,part.content,part.loc.start.line-1)
  }
  const template=parsed.descriptor.template
  if (template) for (const match of template.content.matchAll(/\bas\s+any\b|:\s*any(?:[)\],]|[ >]\s*=>)/g))
    errors.push({file,line:template.loc.start.line+template.content.slice(0,match.index).split('\n').length-1,
      message:'template any'})
}
const counts=Object.entries(annotations).reduce((all,[file,n])=>{
  const group=file.split('/')[0]
  all[group]=(all[group]||0)+n
  return all
},{})
const summary={files:files.length,totals,explicitAny:counts,violations:errors.length}
if (process.argv.includes('--json')) console.log(JSON.stringify({summary,errors},null,2))
else {
  console.log(JSON.stringify(summary))
  for(const row of errors.slice(0,25)) console.log([row.file,row.line,row.message].join(':'))
}
if (errors.length) process.exitCode=1
