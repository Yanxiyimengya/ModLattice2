// Run with Electron after npm run build. Uses the actual Vue menu, preload and native publisher.
const {app,Menu,dialog}=require('electron')
const {strict:assert}=require('node:assert')
const fs=require('node:fs'),path=require('node:path')
// An optional packaged app path exercises the shipped page, preload and publisher.
const packaged=process.argv.slice(2).find(a=>!a.startsWith('--'))
const payload=packaged?path.resolve(packaged,'resources/app'):path.resolve(__dirname,'../..')
const {createMainWindow,entry}=require(path.join(payload,'dist-electron/window'))
const targets=require(path.join(payload,'dist-electron/application/javaTargets.json'))
const {fixture}=require('./fixture.cjs')
const output=path.resolve(__dirname,'../.output')
fs.mkdirSync(output,{recursive:true})
const root=fs.mkdtempSync(output+'/version-ui-')
const data=path.join(root,'profile'),dest=path.join(root,'exports')
for(const d of [data,dest])fs.mkdirSync(d)
app.setPath('userData',data)
app.commandLine.appendSwitch('force-device-scale-factor','1')
app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion')
const delay=n=>new Promise(r=>setTimeout(r,n))
async function run(){
  console.log(root)
  Menu.setApplicationMenu(null)
  const workspace=await fixture(root,true)
  await workspace.app.dispose()
  dialog.showOpenDialog=async()=>({canceled:false,filePaths:[dest]})
  const win=createMainWindow({path:workspace.project,data,request:'versions',parent:process.pid,headless:false})
  win.setContentSize(1400,925)
  const page=win.webContents
  page.setBackgroundThrottling(false)
  const js=s=>page.executeJavaScript(s,true)
  await win.loadURL(entry)
  const find=(selector,regex)=>'[...document.querySelectorAll('+JSON.stringify(selector)+')].find(e=>e.getBoundingClientRect().width&&'+regex+'.test(e.textContent.trim()))'
  const query=key=>'document.querySelector('+JSON.stringify(key)+')'
  async function wait(expr){
    for(let i=0;i<120;i++){if(await js('!!('+expr+')'))return;await delay(160)}
    throw Error(expr+' '+(await js('document.body.innerText.slice(-640)')))
  }
  async function click(expr){
    await wait(expr)
    await js('('+expr+').click()')
    await delay(270)
  }
  const shot=async name=>{
    await delay(440)
    await page.capturePage()
    await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))')
    await delay(140)
    fs.writeFileSync(root+'/'+name+'.png',(await page.capturePage()).toPNG())
  }
  try{
    const machine=process.argv.includes('--machine')
    if(machine||process.argv.includes('--storage')){
      const search=query('.library .search input')
      await wait(search)
      await js(search+'.value="block1";'+search+'.dispatchEvent(new Event("input",{bubbles:true}))')
      await wait(query('[data-object$="block1.json"]'))
      await js(search+'.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}))')
      await click(query('[data-block-add]'))
      const badge=query('.component-dialog [data-support="modlattice:'+(machine?'machine':'storage')+'"]')
      await wait(badge)
      assert.match(await js(badge+'.title'),/Java.*\n.*1\.21\.90/)
      if(machine)await wait(query('.component-dialog.compact'))
      await shot('component-picker')
      await js(badge+'.closest("[role=treeitem]").dispatchEvent(new MouseEvent("click",{bubbles:true,detail:2}))')
      if(machine){
        const edit=query('[data-machine-edit]')
        const cell=i=>query('[data-machine-cell="'+i+'"]')
        await wait(edit)
        await wait(query('.block-components [data-field="capacity"]'))
        await shot('machine-inspector')
        await click(edit)
        await wait(cell(10))
        assert.equal(await js(cell(10)+'.dataset.role'),'input')
        await click(cell(10))
        await click(cell(11))
        assert.equal(await js(cell(11)+'.dataset.role'),'input')
        await js(`(()=>{const d=new DataTransfer();for(const [i,name] of [[16,'dragstart'],[15,'drop'],[16,'dragend']]){
          document.querySelector('[data-machine-cell="'+i+'"]').dispatchEvent(new DragEvent(name,{dataTransfer:d,bubbles:true,cancelable:true}))
        }})()`)
        await wait(cell(15)+'.dataset.role==="output"')
        await shot('machine-layout')
        await click(query('[data-machine-add]'))
        assert(await js(query('[data-machine-save]')+'.disabled'))
        await click(query('.machine-editor .line:last-child > button:last-child'))
        await wait('!'+query('[data-machine-save]')+'.disabled')
        await click(query('[data-machine-save]'))
        await wait('!'+cell(10))
        const save=query('button[aria-label="保存项目"],button[aria-label="Save Project"]')
        await wait(save+'?.disabled===false')
        await click(save)
        const source=path.join(workspace.project,'extensions/bedrock')
        const committed=()=>fs.readdirSync(source).some(f=>f.endsWith('.json')&&fs.readFileSync(path.join(source,f),'utf8').includes('modlattice:machine'))
        for(let i=0;i<100&&!committed();i++)await delay(200)
        assert(committed(),'Missing machine in saved project')
        const {snapshot}=await require(path.join(payload,'dist-electron/hosts/node')).openProject(workspace.project)
        const build=require(path.join(payload,'dist-electron/composition')).itemPublisher()
        const jar=await build(snapshot,'fabric','1.21.4')
        const config=JSON.parse(Buffer.from(require('fflate').unzipSync(jar.bytes)['modlattice/items-v1.json']))
        assert.deepEqual(config.blocks[0].storage.machine.layout,{input:11,progress:13,output:15,energy:22})
        // A committed file can already be visible to the host while the editor
        // is still replacing the project snapshot and rebuilding its inspector.
        await wait(save+'?.disabled===true && '+edit+'?.disabled===false && !document.body.innerText.includes("● Sunny")')
        await delay(800)
        await click(edit)
        await wait(cell(11))
        assert.equal(await js(cell(11)+'.dataset.role'),'input')
        assert.equal(await js(cell(15)+'.dataset.role'),'output')
        console.log('PASS machine picker, inspector, click/drag, recipe validation and layout commit')
        return
      }
      await wait(query('.block-components [data-field="rows"]'))
      await wait(query('.block-components [data-field="open"]'))
      assert.equal(await js(query('.block-components .add-component')),null)
      await shot('storage-inspector')
      console.log('PASS storage picker and inspector')
      return
    }
    const install=query('.installation select'),mcField=query('.minecraft-select select')
    const openRuntime=async()=>{
      await click(query('.game-menu'))
      await click(find('[role^=menuitem],.l-menu-item',/^(运行目标|Run target)/i))
      await wait(install)
    }
    async function pick(expr,value){
      await js('(()=>{const s='+expr+';s.value="'+value+'";s.dispatchEvent(new Event("change",{bubbles:true}))})()')
      await wait(expr+'.value==="'+value+'"')
    }
    await openRuntime()
    for(const [loader,v] of [['neoforge','1.21.1'],['fabric','1.16.5'],['forge','1.12.2']]){
      await pick(install,'java:'+loader)
      await wait(mcField)
      assert.deepEqual(await js('Array.from('+mcField+'.options,o=>o.value)'),Object.keys(targets).filter(k=>targets[k].loaders[loader]))
      await pick(mcField,v)
    }
    await shot('runtime')
    await click(query('.save-target'))
    await wait(query('.target-name')+'?.textContent.includes("1.12.2")')
    await openRuntime()
    await wait(mcField+'.value==="1.12.2"')
    await pick(mcField,'1.16.5')
    await click(query('.run-body .line button'))
    await wait(mcField+'?.value==="1.16.5"')
    await click(find('.run-target footer button',/^(取消|Cancel)$/))
    await wait(query('.target-name')+'?.textContent.includes("1.12.2")')
    await openRuntime()
    await wait(mcField+'.value==="1.12.2"')
    await pick(mcField,'1.20.1')
    await click(query('.save-target'))
    await wait(query('.target-name')+'?.textContent.includes("1.20.1")')
    await openRuntime()
    await wait(mcField+'.value==="1.20.1"')
    await pick(mcField,'1.12.2')
    await click(query('.save-target'))
    await wait(query('.target-name')+'?.textContent.includes("1.12.2")')
    await click(find('.menu-trigger:enabled',/^(项目|Project)$/))
    await click(find('[role^=menuitem],.l-menu-item',/^(导出包|Export Package)/))
    const target=query('[data-java-version] select')
    await wait(target)
    assert.equal(await js(target+'.value'),'1.21.4')
    assert.equal(await js(target+'.options.length'),Object.keys(targets).length)
    await delay(600)
    await shot('versions')
    async function select(mc){
      await js('(()=>{const s='+target+';s.value="'+mc+'";s.dispatchEvent(new Event("change",{bubbles:true}))})()')
      await wait(target+'.value==="'+mc+'"')
    }
    const platform=k=>query('[data-platform='+k+']')
    const checkbox=k=>'('+platform(k)+'.matches("input")?'+platform(k)+':'+platform(k)+'.querySelector("input"))'
    for(const mc of ['1.12.2','1.16.5','1.20.1','1.21.1']){
      await select(mc)
      const loaders=targets[mc].loaders
      for(const k of ['fabric','forge','neoforge']){
        assert.equal(await js(checkbox(k)+'.disabled'),!loaders[k])
        assert.equal(await js(checkbox(k)+'.checked'),!!loaders[k])
      }
      await shot('selection-'+mc)
    }
    if(await js(checkbox('bedrock')+'.checked'))await click(checkbox('bedrock'))
    assert(await js(checkbox('fabric')+'.checked'))
    await shot('selection')
    await click(query('.export-dialog button[type=submit]'))
    await wait(query('[data-batch-result]')+'?.textContent.includes("mlsugar-fabric-1.21.1.jar")')
    await shot('published')
    assert(await js(query('.target-name')+'.textContent.includes("1.12.2")'))
    const all=fs.readdirSync(dest,{recursive:true}).filter(f=>f.endsWith('.jar'))
    assert.equal(all.length,3)
    const jar=fs.readFileSync(path.join(dest,all.find(f=>f.includes('-fabric-'))))
    const meta=JSON.parse(Buffer.from(require('fflate').unzipSync(jar)['fabric.mod.json']))
    assert.equal(meta.depends.minecraft,'1.21.1')
    console.log('PASS',all.join(', '))
  }catch(e){
    await shot('error')
    fs.writeFileSync(root+'/failure.txt',String(e.stack))
    console.log(await js('document.querySelector("[data-java-version]")?.outerHTML?.slice(0,420)'))
    throw e
  }finally{win.destroy()}
}
app.whenReady().then(run).then(()=>app.exit(),e=>{console.error(e);app.exit(1)})
