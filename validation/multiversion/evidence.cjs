/** Publish only reproducible project inputs and measured outputs. No client files or local logs. */
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const {zipSync,unzipSync}=require('fflate')
const assert=require('node:assert/strict')
const {root,json}=require('../../runtime-java/portable/prepare.cjs')
const [release,example,advanced,windowDir,worldDir]=process.argv.slice(2).map(s=>path.resolve(s))
const main=path.join(release,...windowDir?['resources','app']:[],'dist-electron')
const {openProject}=require(main+'/hosts/node')
const {itemPublisher}=require(main+'/composition')
const {javaVersions,javaTarget}=require(main+'/application/itemTargets')
const digest=b=>crypto.createHash('sha256').update(b).digest('hex')
const expected=['item','recipe','trade','loot event','loot blocks/block1','loot entities/entity1','dimension','block','mob']

function addProject(folder,files,dir){
  for(const f of fs.readdirSync(folder,{recursive:true,withFileTypes:true}))if(f.isFile()){
    const file=path.join(f.parentPath,f.name),key=path.relative(folder,file).replaceAll('\\','/')
    assert(/^(?:modlattice\.json|(?:assets|content|extensions|profiles|sources)\/.+)$/.test(key))
    const b=fs.readFileSync(file)
    assert(!/[A-Z]:[\\/]|\/Users\//i.test(b.toString('utf8')),key)
    files[dir+'/'+key]=b
  }
}
function verified(mc,loader,hash){
  const dirs=[path.join(root,'loaders',loader+'-'+mc)]
  if(loader==='fabric')dirs.push(path.join(root,mc))
  return dirs.filter(d=>fs.existsSync(d)).flatMap(d=>fs.readdirSync(d)
    .filter(k=>k.startsWith('test-')).map(k=>path.join(d,k)))
    .sort((a,b)=>fs.statSync(b).birthtimeMs-fs.statSync(a).birthtimeMs)
    .find(p=>fs.existsSync(p+'/verified.json')&&json(p+'/verified.json').sha256===hash)
}
async function collect(){
  const basic=(await openProject(example)).snapshot,extended=(await openProject(advanced)).snapshot
  const build=itemPublisher(),files={},checks=[],report=[],pending=[]
  addProject(example,files,'Sugar')
  addProject(advanced,files,'SugarScripts')
  for(const mc of javaVersions){
    const pin=javaTarget(mc)
    for(const [loader,version] of Object.entries(pin.loaders)){
      const key=loader+'-'+mc,dir=pin.scripts?'SugarScripts':'Sugar'
      const {name,bytes}=await build(pin.scripts?extended:basic,loader,mc)
      const sha256=digest(bytes),run=verified(mc,loader,sha256)
      if(!run){pending.push(key);continue}
      const proof=json(run+'/verified.json')
      assert.equal(digest(fs.readFileSync(run+'/mods/project.jar')),sha256)
      assert.equal(proof.mc,mc)
      assert.equal(proof.loader,loader)
      const items=proof.results.slice(0,-1).map(l=>l.slice(5))
      if(pin.scripts&&pin.pack<=8)assert(items.includes('explosion'),key)
      if(pin.scripts){
        assert(items.includes('custom terrain')&&items.includes('key mapping'),key)
        const reply=items.find(s=>s.startsWith('playerSpawn, command, key, client-server-client-server'))
        for(const tag of ['ml_key','ml_spawn','ml_command','ml_reply'])assert(reply?.includes(tag),key)
      }
      assert.deepEqual(items.filter(i=>!i.startsWith('playerSpawn')&&!['custom terrain','key mapping','explosion'].includes(i)),expected)
      assert(proof.results.every(s=>s.startsWith('PASS ')))
      assert(proof.results.at(-1).startsWith('PASS render motion '))
      const [min,max]=proof.results.at(-1).slice(19).split(' .. ').map(Number)
      assert(max-min>15,key)
      files['mods/'+name]=bytes
      files['checks/'+key+'.json']=fs.readFileSync(run+'/verified.json')
      files['checks/'+key+'.png']=fs.readFileSync(run+'/screenshots/result.png')
      report.push({mc,loader,version,project:dir,sha256,checks:proof.results.length})
      checks.push(sha256+'  mods/'+name)
    }
  }
  console.log('Verified',report.length,'targets,',report.reduce((n,r)=>n+r.checks,0),'checks')
  if(pending.length)throw Error('Game verification pending for exact artifacts: '+pending.join(', '))
  if(!windowDir)return
  if(worldDir){
    const world=(await openProject(worldDir)).snapshot
    addProject(worldDir,files,'world/SugarWorld')
    const worldReport=[]
    for(const row of report.filter(r=>javaTarget(r.mc).classic)){
      const {mc,loader}=row,key=loader+'-'+mc
      const {name,bytes}=await build(world,loader,mc)
      const sha256=digest(bytes),run=verified(mc,loader,sha256)
      assert(run,'Missing script world verification for '+key)
      assert.equal(digest(fs.readFileSync(run+'/mods/project.jar')),sha256)
      const proof=json(run+'/verified.json')
      assert.equal(proof.mc,mc)
      assert.equal(proof.loader,loader)
      assert.equal(proof.results.length,row.checks)
      assert(proof.results.every(s=>s.startsWith('PASS ')))
      const marks=proof.results.find(s=>s.startsWith('PASS playerSpawn'))
      for(const tag of ['ml_key','ml_spawn','ml_command','ml_reply','ml_world'])assert(marks?.includes(tag),key)
      worldReport.push({...row,project:'world/SugarWorld',sha256})
      files['world/'+name]=bytes
      files['world/'+key+'.json']=fs.readFileSync(run+'/verified.json')
      files['world/'+key+'.png']=fs.readFileSync(run+'/screenshots/result.png')
      checks.push(sha256+'  world/'+name)
    }
    files['world/matrix.json']=Buffer.from(JSON.stringify(worldReport,null,2)+'\n')
    console.log('Verified extra world scripts for',worldReport.length,'classic targets')
  }
  files['SHA256SUMS.txt']=Buffer.from(checks.join('\n')+'\n')
  files['matrix.json']=Buffer.from(JSON.stringify(report,null,2)+'\n')
  for(const shot of fs.readdirSync(windowDir).filter(f=>/^(selection[^/]*|published)\.png$/.test(f))){
    files['editor/'+shot]=fs.readFileSync(path.join(windowDir,shot))
  }
  assert(files['editor/published.png'])
  files['README.md']=Buffer.from([
    '# Sugar',
    '基础项目在 Sugar，含脚本的项目在 SugarScripts。用 ModLattice 打开对应文件夹。matrix.json 列出每个版本实测所用的工程和加载器。',
    '从 mods 选择与当前实例匹配的一个 JAR，Fabric 实例还需要安装对应的 Fabric API。所有项目共用命名空间，请勿同时安装。建议新建测试世界。',
    ...(worldDir?['world 目录是额外的经典版回归测试。仅在一次性测试世界单独安装。角色出生时会在玩家上方 Y=247 的空气格放置红色羊毛，读回数据后还原为空气。全部通过后添加 ml_world 标记。']:[]),
    '允许命令后可以用 /give @s mlsugar:berry、/give @s mlsugar:block1 和 /summon mlsugar:entity1 试用。脚本示例默认按 G，用 /tag @s list 查看 ml_key 和 ml_reply。/mlsugar:check 会添加 ml_command。',
    'checks 中的截图和记录来自独立测试模组。平台由测试模组搭建。实际模组不会自动放置平台，传送到空维度前应先准备落脚点。功能边界见 versions.md。',
    '| Minecraft | 加载器 | 工程 | 通过检查 | SHA-256 前缀 |',
    '|---|---|---|---:|---|',
    ...report.map(r=>'| '+[r.mc,r.loader+' '+r.version,r.project,r.checks,r.sha256.slice(0,12)].join(' | ')+' |')
  ].join('\n')+'\n')
  files['versions.md']=fs.readFileSync(path.resolve(__dirname,'../../docs/java-versions.md'))
  const output=path.resolve(path.dirname(release),'Sugar-multiversion.zip')
  const contents=zipSync(files,{level:7,mtime:new Date(2000,0,1)})
  fs.writeFileSync(output,contents)
  const copy=unzipSync(fs.readFileSync(output))
  for(const [k,b] of Object.entries(files))assert(Buffer.from(copy[k]).equals(b),k)
  fs.writeFileSync(path.join(path.dirname(release),'matrix.json'),files['matrix.json'])
  console.log(output,contents.length,digest(contents))
}
collect().catch(e=>{console.error(e);process.exitCode=1})
