'use strict'
const { after, test } = require('node:test')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const io = require('node:fs/promises')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const compiled = path.resolve(__dirname,'../..',process.env.ML_KERNEL_OUT || 'dist-electron')
const core = require(path.join(compiled,'kernel'))
const hostPath = path.join(compiled,'hosts/node')
const node = require(hostPath)
const { validateSize } = require(path.join(compiled,'kernel/paths'))
const { createProject, openProject, nodeHost, recoverProject, createBuildCache, digest } = node
const { ProjectStore, MemoryStorage, createBuilder, patchRecord, parseRecord, limits } = core
const base = fs.mkdtempSync(path.join(fs.realpathSync(tmpdir()), 'ml-kernel-'))
after(() => io.rm(base, { recursive: true, force: true, maxRetries: 3 }))
const fixture = () => fs.mkdtempSync(path.join(base,'check-'))
const key = n => '01234567-4321-4321-8abc-' + String(n).padStart(12,'0')
const A = key(1), B = key(2), C = key(3)
const fileA = 'content/' + A + '.json', fileB = 'assets/' + B + '.json'
const source = 'sources/' + B + '.bin', fileC = 'content/' + C + '.json'
const profile = 'profiles/release.json'
const part = 'extensions/alpha/' + A + '.json'
const meta = 'modlattice.json'
const settings = { format:'modlattice', formatVersion:1, id:key(0), name:'岛', namespace:'fog', defaultProfile:'release' }
const profileData = { id:'release', platform:'alpha', mode:'release', version:'1', options:{} }
const first = { id:A, kind:'thing', name:'A', references:[{role:'icon',target:B}], properties:{size:1} }
const asset = { id:B, kind:'bitmap', name:'B', references:[], properties:{}, source }
const last = { id:C, kind:'thing', name:'C', references:[], properties:{} }
const record = (path,value) => ({path,value})
const changedA = (name='next') => record(fileA,{...first,name})
const initial = () => [
  record(meta,settings), record(profile,profileData),
  record('profiles/dev-2.json',{...profileData,id:'dev-2',mode:'debug',loader:{id:'loader',version:'1.1'}}),
  record(fileA,first), record(fileB,asset), record(fileC,last), {path:source,bytes:Uint8Array.of(0,1,254,255)},
  record(part,{version:1,extra:'raw'}),record('extensions/alpha/project.json',{members:[]})
]
const memory = (edits=initial()) => ProjectStore.create(nodeHost,new MemoryStorage(nodeHost),edits)
const error = code => err => err.code === code
const fileAt = (root,relative) => path.join(root,...relative.split('/'))
const snapshotFiles = root => {
  const result = {}
  for (const f of fs.readdirSync(root,{recursive:true})) {
    const file = path.join(root,f), info = fs.lstatSync(file,{bigint:true})
    result[f] = [info.ino,info.mtimeNs,info.isFile()?digest(fs.readFileSync(file)):null]
  }
  return result
}

test('explicit adjacent migration reviews are atomic, immutable and never run on open',async()=>{
  const root = fixture()
  await createProject(root,initial())
  const storage = new node.NodeStorage(root)
  const before = snapshotFiles(root)
  const current = new core.ProjectMigrations(nodeHost)
  const noChange = await current.review(storage)
  assert.deepEqual(noChange.changes,[])
  await current.commit(noChange)
  assert.deepEqual(snapshotFiles(root),before)
  await assert.rejects(current.review(storage,2),error('unsupported-format'))
  const migrate = version=>({from:version-1,to:version,migrate(snapshot) {
    assert.equal(snapshot.version,version-1)
    snapshot.sources.get(source).fill(1)
    return [record(meta,{...snapshot.records.get(meta),formatVersion:version}),
      record(part,{...snapshot.records.get(part),transition:version})]
  }})
  const schema = version=>({version,validate(snapshot){
    assert.equal(snapshot.records.get(part).transition,version)
    assert.deepEqual(Array.from(snapshot.sources.get(source)),[0,1,254,255])
  }})
  const schemas = [schema(2),schema(3)]
  const steps = [migrate(2),migrate(3)]
  assert.throws(()=>new core.ProjectMigrations(nodeHost,schemas,[{...steps[0],to:3}]),error('migration-step'))
  await assert.rejects(new core.ProjectMigrations(nodeHost,schemas,[steps[0]]).review(storage,3),error('migration-missing'))
  const corrupt = new core.ProjectMigrations(nodeHost,schemas,[steps[0],{...steps[1],migrate(s){
    return [record(meta,{...s.records.get(meta),formatVersion:3})]
  }}])
  await assert.rejects(corrupt.review(storage,3))
  const planner = new core.ProjectMigrations(nodeHost,schemas,steps)
  const review = await planner.review(storage,3)
  assert.equal(review.candidate.version,3)
  assert.deepEqual(review.changes.map(x=>x.path),[part,meta])
  assert.deepEqual(snapshotFiles(root),before)
  await assert.rejects(planner.commit({...review}),error('migration-review'))
  const rename = io.rename
  let denied = false
  io.rename = async (from,to)=>{
    if (!denied && to===path.join(root,meta)) {
      denied=true
      throw Object.assign(new Error('denied'),{code:'EACCES'})
    }
    return rename(from,to)
  }
  try { await assert.rejects(planner.commit(review)) } finally { io.rename = rename }
  assert.equal(denied,true)
  assert.deepEqual((await openProject(root)).snapshot.hashes.get(part),review.changes[0].before)
  await assert.rejects(planner.commit(review),error('migration-review'))
  const stale = await planner.review(storage,3)
  const other = await openProject(root)
  await other.commit('next',[changedA()])
  await assert.rejects(planner.commit(stale),error('conflict'))
  await planner.commit(await planner.review(storage,3))
  const after = snapshotFiles(root)
  await assert.rejects(openProject(root),error('unsupported-format'))
  await assert.rejects(current.review(storage),error('unsupported-format'))
  assert.deepEqual(snapshotFiles(root),after)
})

test('cache cleaning skips missing, substituted and forged entries without blocking good pairs',async()=>{
  const app = fixture(), cache = createBuildCache(app)
  const folder = path.join(app,'modlattice-build-v1'), trust = path.join(app,'modlattice-build-trust-v1')
  const keys = ['1','2','3','4','5'].map(x=>x.repeat(64))
  for(const key of keys) await cache.write(key,key,[{path:'file.json',bytes:Buffer.from('{}')}])
  const file = k=>path.join(folder,keys[k]+'.bin')
  const receipt = k=>path.join(trust,keys[k]+'.json')
  fs.unlinkSync(file(0))
  fs.writeFileSync(file(1),'unowned')
  fs.writeFileSync(receipt(2),'not-a-receipt')
  fs.writeFileSync(receipt(3),JSON.stringify({...JSON.parse(fs.readFileSync(receipt(3))),fingerprint:keys[4]}))
  const arbitrary = path.join(folder,'9'.repeat(64)+'.bin')
  fs.writeFileSync(arbitrary,'unowned')
  assert.equal(await createBuildCache(app).clear(),1)
  assert.equal(fs.readFileSync(arbitrary,'utf8'),'unowned')
  assert.equal(fs.readFileSync(file(1),'utf8'),'unowned')
  for(let i=0;i<4;i++) assert.ok(fs.existsSync(receipt(i)))
  assert.ok(fs.existsSync(file(2)) && fs.existsSync(file(3)))
  assert.ok(!fs.existsSync(receipt(4)) && !fs.existsSync(file(4)))
})

test('preserve BOM, exact numeric tokens, escaped keys, whitespace, array positions and unchanged subtrees', async () => {
  const raw = '\uFEFF{ "u\\u006eknown":9007199254740993 \r\n , "name":"X" ,\n "a":[-0 , 0,1e999,9007199254740993,1.00e+03], "obj":{"__proto__":-0} }\r\n'
  const value = parseRecord(raw)
  assert.equal(patchRecord(raw,{...value,name:'Y'}),raw.replace('"X"','"Y"'))
  assert.equal(patchRecord(raw,{...value,a:[true,...value.a]}),raw.replace('[-0','[true,-0'))
  assert.equal(patchRecord(raw,{...value,a:value.a.slice(1)}),raw.replace('[-0 , 0','[0'))
  assert.equal(patchRecord(raw,{...value,a:[...value.a,42]}),raw.replace('03]','03,42]'))
  assert.equal(patchRecord(raw,{...value,a:[value.a[1],value.a[0],...value.a.slice(2)]},value).includes('[0,-0,'),true)
  assert.throws(()=>patchRecord(undefined,{bad:Infinity}),error('invalid-json-value'))
  assert.throws(()=>parseRecord('{"nest":[{"a":1,"\\u0061":2}]}'),error('duplicate-key'))
  assert.throws(()=>parseRecord('{"a":/* comment */1}'),error('invalid-json'))
  assert.throws(()=>parseRecord('{"a":'+'['.repeat(260)+']'.repeat(260)+'}'),error('json-depth'))
  const metadata = '\uFEFF'+JSON.stringify(settings).replace('"name"', '"plugin":9007199254740993 \r\n , "name"')+'\r\n'
  const store = await memory([{path:meta,text:metadata},...initial().slice(1)])
  await store.commit('rename',[record(meta,{...store.snapshot.manifest,name:'North'})])
  assert.equal(store.snapshot.text.get(meta),metadata.replace('"岛"','"North"'))
  await store.undo()
  assert.equal(store.snapshot.text.get(meta),metadata)
})

test('schema validates the whole candidate, source ownership, identities, duplicate keys and profile support', async () => {
  const store = await memory()
  const base = store.snapshot
  const bad = [
    record(meta,{...settings,formatVersion:2}),
    record(meta,{...settings,defaultProfile:'missing'}),
    record(meta,{...settings,id:A}),
    record(meta,{...settings,id:key(42)}),
    {path:part,text:'{"x":{"a":1,"a":2}}'},
    record(fileA,{...first,id:B}),
    record(fileA,{...first,source}),
    record(fileA,{...first,references:[...first.references,...first.references]}),
    record(fileA,{...first,references:[{role:'miss',target:key(99)}]}),
    record('assets/'+A+'.json',first),
    record('extensions/alpha/'+key(5)+'.json',{}),
    record(profile,{...profileData,mode:'beta'}),
    record(profile,{...profileData,id:'other'}),
    record('profiles/Release.json',{...profileData,id:'Release'}),
    {path:source,remove:true},
    {path:fileB,remove:true},
    {path:source,text:'wrong'},
    {path:part,bytes:Uint8Array.of(1)},
    {path:fileA,remove:true,value:first},
    {path:fileA,text:'{"bad":"\ud800"}'}
  ]
  for (const edit of bad) {
    await assert.rejects(store.commit('reject',[edit]))
    assert.equal(store.snapshot,base)
  }
  assert.equal(store.canUndo,false)
  for (const path of ['../bad.json','C:/a','profiles/aux.json','profiles/dir./x.json','profiles/a .json',
    'content/..\\out.json','/sources/file','sources/'+B+'.ext:abc','extensions/CON/x.json','.git/index',
    'extensions/../'+A+'.json','extensions//project.json','BP/items/test.json']) assert.throws(()=>core.projectPath(path))
  const next = store.preview([record(fileA,{...first,references:[]}),{path:fileB,remove:true},{path:source,remove:true}])
  assert.equal(next.assets.size,0)
  assert.equal(store.snapshot,base)
  assert.deepEqual([...store.graph.dependencies([A])],[A,B])
})

test('memory writes capture mutable arguments synchronously and snapshot access never leaks mutable storage', async () => {
  const storage = new MemoryStorage(nodeHost)
  const store = await ProjectStore.create(nodeHost,storage,initial())
  const base = store.snapshot
  assert.throws(()=>{base.content.get(A).properties.size=99})
  assert.throws(()=>{base.extensions.get(part).extra='unsafe'})
  assert.equal(base.content.set,undefined)
  assert.throws(()=>{base.hashes.clear()})
  base.sources.forEach((bytes,k,map)=>{bytes.fill(99);assert.equal(map.set,undefined)})
  for (const [,bytes] of base.sources) bytes.fill(42)
  assert.deepEqual([...base.sources.get(source)],[0,1,254,255])
  const pending = { ...first,properties:{size:42} }, bytes = Buffer.from([7,8])
  const events = []
  const off = store.subscribe(event=>events.push(event))
  store.subscribe(()=>{throw Error('an observer cannot roll back a commit')})
  const save = store.commit('change',[record(fileA,pending),{path:source,bytes}],base)
  pending.properties.size=12
  bytes.fill(1)
  const after = await save
  assert.equal(after.content.get(A).properties.size,42)
  assert.deepEqual([...after.sources.get(source)],[7,8])
  assert.deepEqual(events[0].affected,[A,B])
  assert.equal(events[0].revision,after.revision)
  assert.throws(()=>store.preview([changedA()],base),error('stale-snapshot'))
  await assert.rejects(store.commit('stale',[changedA()],base),error('stale-snapshot'))
  assert.equal(await store.commit('noop',[record(fileA,after.content.get(A))]),after)
  assert.equal(events.length,1)
  const undone = await store.undo()
  assert.deepEqual([...undone.hashes],[...base.hashes])
  assert.equal(store.canRedo,true)
  const redone = await store.redo()
  assert.deepEqual([...redone.hashes],[...after.hashes])
  assert.deepEqual(events.map(e=>e.type),['commit','undo','redo'])
  off()
  const competing = await Promise.allSettled([store.commit('one',[changedA('one')]),store.commit('two',[changedA('two')])])
  assert.deepEqual(competing.map(r=>r.status),['fulfilled','rejected'])
  assert.equal(events.length,3)
  const disk = await storage.read()
  disk.get(source).fill(255)
  assert.deepEqual([...(await ProjectStore.open(nodeHost,storage)).snapshot.sources.get(source)],[7,8])
})

test('bounded history, reference cycles and the union of old and new invalidation paths', async () => {
  const store = await memory()
  const events = []
  store.subscribe(e=>events.push(e))
  const linked = {...asset,references:[{role:'link',target:A}]}
  const c = {...last,references:[{role:'first',target:B},{role:'second',target:B}]}
  await store.commit('cycle',[record(fileB,linked),record(fileC,c)])
  assert.deepEqual([...store.graph.dependencies([A])],[A,B])
  assert.deepEqual([...store.graph.affected([B])].sort(),[A,B,C])
  assert.equal(store.graph.users(B).length,3)
  const old = store.graph
  await store.commit('sever',[record(fileA,{...first,references:[]}),record(fileB,asset)])
  assert.deepEqual(events.at(-1).affected,[A,B,C])
  assert.equal(old.users(B).length,3)
  assert.equal(store.graph.users(B).length,2)
  for (let i=0;i<=limits.history;i++) await store.commit('iteration',[changedA('v'+i)])
  for (let i=0;i<limits.history;i++) await store.undo()
  assert.equal(store.canUndo,false)
  assert.equal(store.snapshot.content.get(A).name,'v0')
  await store.commit('new branch',[changedA('new')])
  assert.equal(store.canRedo,false)
})

test('read-only open, empty save, only dirty bytes replaced, CAS covers same-size edits and added files', async () => {
  const root = fixture()
  await createProject(root,initial())
  fs.writeFileSync(path.join(root,'README.md'),'external')
  const before = snapshotFiles(root)
  const store = await openProject(root)
  assert.equal(await store.refresh(),store.snapshot)
  await store.commit('no-op',[])
  await store.commit('equal',[record(fileA,first)])
  assert.deepEqual(snapshotFiles(root),before)
  await store.commit('one',[changedA()])
  const after = snapshotFiles(root)
  for (const [pathName,info] of Object.entries(before)) {
    if (info[2] && pathName !== fileA.split('/').join(path.sep)) assert.deepEqual(after[pathName],info,pathName)
  }
  const other = fileAt(root,source)
  const date = new Date(1700000000000)
  fs.utimesSync(other,date,date)
  fs.writeFileSync(other,Buffer.from([9,9,9,9]))
  fs.utimesSync(other,date,date)
  const modified = fs.readFileSync(fileAt(root,fileA))
  await assert.rejects(store.commit('stale',[changedA('bad')]),error('conflict'))
  await assert.rejects(store.undo(),error('conflict'))
  assert.deepEqual(fs.readFileSync(fileAt(root,fileA)),modified)
  assert.equal(store.canUndo,true)
  await store.refresh()
  assert.equal(store.canUndo,false)
  assert.deepEqual([...store.snapshot.sources.get(source)],[9,9,9,9])
  const addition = fileAt(root,'profiles/extra.json')
  fs.writeFileSync(addition,JSON.stringify({...profileData,id:'extra'}))
  await assert.rejects(store.verify(),error('conflict'))
  await assert.rejects(store.commit('member added',[changedA('bad')]),error('conflict'))
  await store.refresh()
  fs.unlinkSync(addition)
  await assert.rejects(store.verify(),error('conflict'))
  assert.equal(fs.readFileSync(path.join(root,'README.md'),'utf8'),'external')
})

test('invalid projects stay untouched, no parent traversal, hard links or junction escapes', async () => {
  const root = fixture()
  const future = JSON.stringify({...settings,formatVersion:10})
  fs.writeFileSync(fileAt(root,meta),future)
  await assert.rejects(openProject(root),error('unsupported-format'))
  await assert.rejects(createProject(root,initial()),error('nonempty-root'))
  assert.equal(fs.readFileSync(fileAt(root,meta),'utf8'),future)
  fs.writeFileSync(fileAt(root,meta),Buffer.from([0xff,0xfe]))
  await assert.rejects(openProject(root),error('invalid-utf8'))
  const other = fixture()
  const store = await createProject(other,initial())
  const external = path.join(root,'outside')
  fs.linkSync(fileAt(other,source),external)
  await assert.rejects(store.verify(),error('unsafe-entry'))
  fs.unlinkSync(external)
  const alias = fileAt(other,'extensions/elsewhere')
  fs.symlinkSync(root,alias,'junction')
  try {
    await assert.rejects(store.commit('unsafe',[record('extensions/elsewhere/project.json',{})]),error('unsafe-entry'))
    assert.equal(fs.existsSync(path.join(root,'project.json')),false)
  } finally { fs.unlinkSync(alias) }
  const gone = other+'-saved'
  fs.renameSync(other,gone)
  fs.mkdirSync(other)
  await assert.rejects(store.verify(),error('root-replaced'))
  assert.deepEqual(fs.readdirSync(other),[])
})

test('two independent disk sessions cannot both save against one baseline', async () => {
  const root = fixture()
  const a = await createProject(root,initial()), b = await openProject(root)
  const results = await Promise.allSettled([a.commit('A',[changedA('left')]),b.commit('B',[changedA('right')])])
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
  const actual = (await openProject(root)).snapshot.content.get(A)
  assert.equal(actual.name,results[0].status==='fulfilled'?'left':'right')
})

test('failure after the first replace restores exact old bytes and publishes nothing', async t => {
  const root = fixture()
  const store = await createProject(root,initial())
  const before = store.snapshot
  const original = io.rename
  let writes = 0
  io.rename = async function(from,to) {
    if (to === fileAt(root,fileA)) ++writes
    if (to === fileAt(root,fileC)) throw Object.assign(new Error('test EACCES'),{code:'EACCES'})
    return original(from,to)
  }
  t.after(()=>{io.rename=original})
  await assert.rejects(store.commit('fail',[changedA(),record(fileC,{...last,name:'updated'})]),error('EACCES'))
  assert.equal(writes,2)
  assert.equal(store.snapshot,before)
  assert.equal(store.canUndo,false)
  await store.verify()
  assert.equal(fs.existsSync(path.join(root,'.modlattice-transaction')),false)
})

test('interrupted process blocks normal open, explicit recovery reverts only unchanged writes', async () => {
  const root = fixture()
  const before = (await createProject(root,initial())).snapshot
  const edits = [changedA(),record(fileC,{...last,name:'updated'})]
  const result = spawnSync(process.execPath,['-e',[
    'const fs = require("node:fs/promises"), [modulePath,root,target,edits] = process.argv.slice(1)',
    'const rename = fs.rename',
    'fs.rename = async (from,to) => { await rename(from,to); if (to === target) process.exit(91) }',
    'require(modulePath).openProject(root).then(store=>store.commit("interrupted",JSON.parse(edits)))'
  ].join('\n'),hostPath,root,fileAt(root,fileA),JSON.stringify(edits)],{encoding:'utf8',windowsHide:true})
  assert.equal(result.status,91,result.stderr)
  await assert.rejects(openProject(root),error('transaction-pending'))
  const firstPath = fileAt(root,fileA), applied = fs.readFileSync(firstPath)
  fs.writeFileSync(firstPath,'outside')
  await assert.rejects(recoverProject(root),error('rollback-conflict'))
  assert.equal(fs.readFileSync(firstPath,'utf8'),'outside')
  fs.writeFileSync(firstPath,applied)
  assert.equal(await recoverProject(root),'rolled-back')
  const after = await openProject(root)
  assert.deepEqual([...after.snapshot.hashes].sort(),[...before.hashes].sort())
})

function adapter() {
  return {
    id:'alpha', version:'1',
    plan(snapshot) {
      const units = [
        {key:'combined',inputs:[],dependsOn:['a','b'],build:({dependencies})=>[{
          path:'output/data.txt',bytes:Buffer.concat([...dependencies.values()].map(files=>files[0].bytes))
        }]},
        {key:'a',inputs:[A],build:({snapshot})=>[{
          path:'items/data.txt',bytes:Buffer.from(snapshot.content.get(A).name)
        }]},
        {key:'b',inputs:[B],build:({snapshot})=>[{
          path:'assets/data.bin',bytes:snapshot.sources.get(source)
        }]}
      ]
      if (snapshot.content.has(C)) units.push({key:'c',inputs:[fileC],build:({snapshot})=>[{
        path:'other.txt',bytes:Buffer.from(snapshot.content.get(C).name)
      }]})
      return units
    }
  }
}
const fingerprints = result => [...result.files].map(([file,bytes])=>[file,digest(bytes)])

test('loader extensions invalidate UUID inputs, their users and cycles only in the selected target', async () => {
  const store = await memory()
  const builder = createBuilder({host:nodeHost})
  const ext = 'extensions/alpha-loader/'+B+'.json'
  const target = adapter()
  const plan = target.plan
  target.plan = (snapshot,profile) => {
    const units = plan(snapshot)
    units.find(unit=>unit.key==='b').build = () => [{
      path:'assets/data.bin',bytes:Uint8Array.of(profile.loader ? snapshot.extensions.get(ext)?.n ?? 0 : 0)
    }]
    return units
  }
  const run = (name='dev-2') => builder.build(store.snapshot,name,target)
  await run()
  await run('release')
  for (const n of [1,2,0]) {
    await store.commit('extension',[n ? record(ext,{n}) : {path:ext,remove:true}])
    const result = await run()
    assert.deepEqual([...result.files.get('output/data.txt')],[65,n])
    assert.equal(result.stats.rebuilt,3)
    assert.equal((await run()).stats.hits,4)
    assert.equal((await run('release')).stats.hits,4)
  }
  await store.commit('cycle',[record(fileB,{...asset,references:[{role:'parent',target:A}]})])
  await run()
  await store.commit('extension',[record(ext,{n:3})])
  assert.equal((await run()).stats.rebuilt,3)
})

test('incremental build counts hits, invalidations, cyclic resources, profiles, stale outputs and forced rebuilds', async t => {
  const store = await memory()
  const builder = createBuilder({host:nodeHost}), target = adapter()
  const run = (options, profileId='release') => builder.build(store.snapshot,profileId,target,options)
  const cold = await run()
  assert.deepEqual(cold.stats,{hits:0,discarded:0,rebuilt:4})
  const hot = await run()
  assert.deepEqual(hot.stats,{hits:4,discarded:0,rebuilt:0})
  hot.files.get('items/data.txt').fill(0)
  assert.deepEqual(fingerprints(hot),fingerprints(cold))
  await store.commit('other profile',[record('profiles/dev-2.json',{...profileData,id:'dev-2',mode:'debug',version:'2'})])
  assert.equal((await run()).stats.hits,4)
  assert.equal((await run(undefined,'dev-2')).stats.rebuilt,4)
  await store.commit('leaf',[record(fileC,{...last,name:'Other'})])
  assert.deepEqual((await run()).stats,{hits:3,discarded:1,rebuilt:1})
  await store.commit('transitive',[{path:source,bytes:Uint8Array.of(1,2)}])
  const changed = await run()
  assert.deepEqual(changed.stats,{hits:1,discarded:3,rebuilt:3})
  assert.deepEqual([...changed.files.get('output/data.txt')],[65,1,2])
  await store.commit('create cycle',[record(fileB,{...asset,references:[{role:'parent',target:A}]})])
  assert.equal((await run()).stats.rebuilt,3)
  await store.commit('change cycle',[changedA()])
  assert.equal((await run()).stats.rebuilt,3)
  const forced = await run({fresh:true})
  assert.deepEqual(forced.stats,{hits:0,discarded:0,rebuilt:4})
  assert.deepEqual(fingerprints(forced),fingerprints(await run()))
  target.version = '2'
  assert.equal((await run()).stats.rebuilt,4)
  await store.commit('remove',[{path:fileC,remove:true}])
  const smaller = await run()
  assert.equal(smaller.files.has('other.txt'),false)
  assert.equal(smaller.stats.hits,3)
  t.diagnostic(JSON.stringify({cold:cold.stats,hot:hot.stats,changed:changed.stats,forced:forced.stats}))
})

test('build graph rejects cycles, escapes, duplicate output names, missing profiles and unsupported adapters', async () => {
  const {snapshot} = await memory()
  const run = (units,id='alpha',profileId='release') => createBuilder({host:nodeHost}).build(snapshot,profileId,{
    id,version:'1',plan:()=>units
  })
  const unit = (key,path,dependsOn=[])=>({key,inputs:[],dependsOn,build:()=>[{path,bytes:new Uint8Array()}]})
  await assert.rejects(run([unit('a','a',['a'])]),error('build-cycle'))
  await assert.rejects(run([unit('a','a',['unknown'])]),error('missing-build-dependency'))
  await assert.rejects(run([unit('a','one'),unit('a','two')]),error('duplicate-unit'))
  await assert.rejects(run([unit('a','A/File'),unit('b','a/file')]),error('path-collision'))
  await assert.rejects(run([unit('a','a'),unit('b','a/file')]),error('path-collision'))
  await assert.rejects(run([unit('a','../escape')]),error('unsafe-path'))
  await assert.rejects(run([],'other'),error('unsupported-platform'))
  await assert.rejects(run([],'alpha','absent'),error('missing-profile'))
})

test('trusted cache survives a fresh process, detects modified names and bytes, and clears only owned outputs', async t => {
  const root = fixture(), app = fixture()
  const store = await createProject(root,initial())
  const cache = createBuildCache(app), builder = createBuilder({host:nodeHost,cache})
  const run = () => builder.build(store.snapshot,'release',adapter())
  const cold = await run()
  const result = spawnSync(process.execPath,['-e',[
    'const [modules,root,app] = process.argv.slice(1)',
    'const {openProject,nodeHost,createBuildCache}=require(modules+"/hosts/node")',
    'const {createBuilder}=require(modules+"/kernel")',
    'const A="'+A+'", B="'+B+'", C="'+C+'", source="'+source+'", fileC="'+fileC+'"',
    adapter.toString(),
    'openProject(root).then(store=>createBuilder({host:nodeHost,cache:createBuildCache(app)}).build(store.snapshot,"release",adapter())).then(result=>console.log(JSON.stringify(result.stats)))'
  ].join('\n'),compiled,root,app],{encoding:'utf8',windowsHide:true})
  assert.equal(result.status,0,result.stderr)
  assert.deepEqual(JSON.parse(result.stdout),{hits:4,discarded:0,rebuilt:0})
  const folder = path.join(app,'modlattice-build-v1')
  const name = fs.readdirSync(folder).find(f=>f.endsWith('.bin'))
  const pathName = path.join(folder,name)
  const payload = fs.readFileSync(pathName)
  payload[payload.length-1] ^= 0x1
  fs.writeFileSync(pathName,payload)
  const repaired = await run()
  assert.deepEqual(repaired.stats,{hits:3,discarded:1,rebuilt:1})
  assert.deepEqual(fingerprints(repaired),fingerprints(cold))
  const trust = path.join(app,'modlattice-build-trust-v1',name.replace('.bin','.json'))
  fs.writeFileSync(pathName,payload)
  fs.writeFileSync(trust,JSON.stringify({...JSON.parse(fs.readFileSync(trust)),digest:digest(payload)}))
  const session = await run()
  assert.deepEqual(session.stats,{hits:3,discarded:1,rebuilt:1})
  assert.deepEqual(fingerprints(session),fingerprints(cold))
  fs.writeFileSync(path.join(folder,'unrelated'),'keep')
  fs.writeFileSync(path.join(app,'deployment.json'),'keep')
  assert.equal(await cache.clear(),4)
  assert.equal(fs.readFileSync(path.join(folder,'unrelated'),'utf8'),'keep')
  assert.equal(fs.readFileSync(path.join(app,'deployment.json'),'utf8'),'keep')
  assert.equal((await run()).stats.rebuilt,4)
  t.diagnostic(JSON.stringify({crossProcess:JSON.parse(result.stdout),corrupt:repaired.stats,tamperedReceipt:session.stats}))
})

test('separate internal count and byte budgets accept old logical caps, refuse oversize sources before allocation', async () => {
  const MiB = 1024*1024
  assert.ok(limits.files >= 30000*3+4)
  validateSize(source,64*MiB)
  validateSize(source,256*MiB)
  validateSize(part,64*MiB*6)
  validateSize(part,16*MiB)
  assert.throws(()=>validateSize(part,limits.json+1),error('file-limit'))
  const root = fixture()
  await createProject(root,initial())
  const file = fileAt(root,source)
  try {
    fs.truncateSync(file,64*MiB)
    const opened = await openProject(root)
    assert.equal(opened.snapshot.hashes.get(source),digest(fs.readFileSync(file)))
    fs.truncateSync(file,limits.source+1)
    await assert.rejects(openProject(root),error('file-limit'))
  } finally { fs.truncateSync(file,4) }
})
