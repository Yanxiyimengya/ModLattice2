// Run with Electron after npm run build. Uses the actual Vue menu, preload and native publisher.
const {app,Menu,dialog}=require('electron')
const {strict:assert}=require('node:assert')
const fs=require('node:fs'),path=require('node:path')
// An optional packaged app path exercises the shipped page, preload and publisher.
const payload=process.argv[2]?path.resolve(process.argv[2],'resources/app'):path.resolve(__dirname,'../..')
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
    await click(find('.menu-trigger:enabled',/^(项目|Project)$/))
    await click(find('[role^=menuitem],.l-menu-item',/^(导出包|Export Package)/))
    const target=query('[data-java-version] select')
    await wait(target)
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
