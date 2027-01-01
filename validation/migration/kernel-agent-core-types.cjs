'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const path=require('node:path')
const ts=require('typescript')
const root=path.resolve(__dirname,'../..')
const core=path.join(root,'electron/agent/core')
const relative=(base,file)=>path.relative(base,file).replaceAll('\\','/')

function settings(file){
  const {config,error}=ts.readConfigFile(path.join(root,file),ts.sys.readFile)
  assert.equal(error,undefined)
  const parsed=ts.parseJsonConfigFileContent(config,ts.sys,root)
  assert.deepEqual(parsed.errors,[])
  assert.equal(parsed.options.strict,true)
  return parsed
}
function compile(roots,options){
  const program=ts.createProgram(roots,{...options,noEmit:true})
  const errors=ts.getPreEmitDiagnostics(program)
  assert.equal(errors.length,0,ts.formatDiagnostics(errors,{
    getCanonicalFileName:file=>file,getCurrentDirectory:()=>root,getNewLine:()=>'\n',
  }))
  return program
}

test('every agent core module compiles without Node, Electron, platform or ambient host declarations',()=>{
  const {fileNames,options}=settings('tsconfig.agent-core.json')
  assert.deepEqual(options.types,[])
  assert.deepEqual(options.lib,['lib.es2022.d.ts','lib.webworker.d.ts'])
  assert.equal(path.resolve(options.rootDir),core)
  const expected=ts.sys.readDirectory(core,['.ts']).map(file=>relative(core,file)).sort()
  assert.ok(expected.includes('authority.ts') && expected.includes('harness.ts') && expected.includes('store.ts'))
  assert.deepEqual(fileNames.map(file=>relative(core,file)).sort(),expected)
  const program=compile(fileNames,options)
  const checker=program.getTypeChecker()
  const standard=new Set(['AbortController','AbortSignal','structuredClone','TextEncoder','URL'])
  for(const file of program.getSourceFiles()){
    const name=relative(core,file.fileName)
    if(file.isDeclarationFile){
      assert.match(file.fileName.replaceAll('\\','/'),/\/node_modules\/(?:typescript\/lib\/lib\.|jsonc-parser\/)/)
      continue
    }
    assert.ok(expected.includes(name),name)
    function visit(node){
      if(ts.isImportDeclaration(node)||ts.isExportDeclaration(node)){
        const spec=node.moduleSpecifier
        if(spec)assert.ok(ts.isStringLiteral(spec)&&(spec.text.startsWith('.')||spec.text==='jsonc-parser'),name)
      }
      if(ts.isCallExpression(node)){
        assert.notEqual(node.expression.kind,ts.SyntaxKind.ImportKeyword,name)
        assert.doesNotMatch(node.expression.getText(file),/^(?:require|Date\.now|performance\.now)$/,name)
      }
      if(ts.isIdentifier(node) && !(ts.isPropertyAccessExpression(node.parent)&&node.parent.name===node)){
        const declarations=checker.getSymbolAtLocation(node)?.declarations??[]
        if(declarations.some(row=>row.getSourceFile().fileName.endsWith('lib.webworker.d.ts')))
          assert.ok(standard.has(node.text),name+' → '+node.text)
      }
      ts.forEachChild(node,visit)
    }
    visit(file)
  }
})

test('Node adapters keep the public argument and result types of the core contracts',()=>{
  const {options}=settings('tsconfig.electron.json')
  compile([path.join(root,'validation/types/agent-runtime.ts')],{...options,rootDir:root})
})

test('host callers resolve concrete runtime services from the Node adapter modules',()=>{
  const electron=path.join(root,'electron')
  const host=new Map([
    ['uid','node/data'],['digest','node/data'],['deadline','node/data'],['EncryptedStore','node/store'],
    ['Authority','node/runtime'],['Catalog','node/runtime'],['Harness','node/runtime'],
    ['Observations','node/runtime'],['pack','node/runtime'],
  ])
  const used=new Set()
  for(const file of ts.sys.readDirectory(electron,['.ts'])){
    const name=relative(electron,file)
    if(/^agent\/(?:core|node)\//.test(name))continue
    const source=ts.createSourceFile(file,ts.sys.readFile(file),ts.ScriptTarget.Latest)
    for(const row of source.statements){
      if(!ts.isImportDeclaration(row)||!ts.isStringLiteral(row.moduleSpecifier))continue
      const clause=row.importClause
      if(!clause?.namedBindings||clause.isTypeOnly||!ts.isNamedImports(clause.namedBindings))continue
      const target=relative(path.join(electron,'agent'),path.resolve(path.dirname(file),row.moduleSpecifier.text))
      if(!/^(?:core|node)\//.test(target))continue
      for(const item of clause.namedBindings.elements){
        const key=(item.propertyName??item.name).text
        if(item.isTypeOnly||!host.has(key))continue
        assert.equal(target,host.get(key),name+' → '+key)
        used.add(key)
      }
    }
  }
  for(const key of ['uid','digest','deadline','EncryptedStore','Authority','Harness','Catalog'])assert.ok(used.has(key),key)
})
