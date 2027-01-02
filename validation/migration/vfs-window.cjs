// Run with Electron after npm run build. Uses a disposable profile and project.
const {app,Menu}=require('electron')
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path')
const {createMainWindow,entry}=require('../../dist-electron/window')
const {nativeWorkspace}=require('../../dist-electron/workspace')
const output=path.resolve(__dirname,'../.output')
fs.mkdirSync(output,{recursive:true})
const root=fs.mkdtempSync(path.join(output,'vfs-ui-'))
const data=path.join(root,'profile')
fs.mkdirSync(data)
app.setPath('userData',data)
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))

async function run(){
  Menu.setApplicationMenu(null)
  const workspace=nativeWorkspace(data,new Set([root]),new Set(),()=>{})
  const {api}=workspace
  const {id,project}=await api.createProject(root,{version:'1.26.70',kind:'ice',name:'VFS',namespace:'demo',defaultScope:'common',type:'附加包'})
  const create=spec=>api.createContent(id,{creationScope:'common',language:'js',...spec})
  const block=await create({kind:'block',id:'demo:ruby',name:'Ruby'})
  const item=await create({kind:'item',id:'demo:berry',name:'Berry',itemPreset:'plain'})
  const script=await create({kind:'script',id:'main',name:'main',source:'// @modlattice common\n// vfsSmokeTest\n'})
  const {entries}=await api.catalog(id)
  const address=source=>entries.find(f=>f.path===source).virtualPath
  await workspace.dispose()
  const win=createMainWindow({path:project.path,data,request:'vfs',parent:process.pid,headless:false})
  win.setContentSize(1400,925)
  const page=win.webContents
  page.setBackgroundThrottling(false)
  const js=source=>page.executeJavaScript(source,true)
  const query=selector=>'document.querySelector('+JSON.stringify(selector)+')'
  async function wait(expr){
    for(let i=0;i<120;i++){if(await js('!!('+expr+')'))return;await delay(120)}
    throw Error(expr+' '+await js('document.body.innerText.slice(-1200)'))
  }
  async function search(file){
    const input=query('.library .search input')
    await wait(input)
    await js(input+'.value='+JSON.stringify(file)+';'+input+'.dispatchEvent(new Event("input",{bubbles:true}))')
    const row=query('.library [data-object]')
    await wait(row+'?.title.includes('+JSON.stringify(file)+')')
    assert.equal(await js(row+'.textContent.trim()'),file.split('/').at(-1))
    return row
  }
  async function open(file){
    await search(file)
    await js(query('.library .search input')+'.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}))')
  }
  try{
    await win.loadURL(entry)
    await open(address(block))
    await wait(query('[data-block-add]'))
    console.log('PASS block inspector',address(block))
    await open(address(script))
    await wait(query('[data-script-setup]'))
    await wait(query('[data-script-setup]')+'?.textContent.includes("/scripts/main.js")')
    await wait(query('.monaco-editor .view-lines')+'?.textContent.includes("vfsSmokeTest")')
    console.log('PASS script editor',address(script))
    const row=await search(address(item))
    await js(row+'.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,clientX:145,clientY:210}))')
    const action='[...document.querySelectorAll(\'[role="menuitem"]\')].find(e=>e.textContent.includes("16"))'
    await wait(action)
    await js(action+'.click()')
    await wait(query('.plugin-preview .after')+'?.textContent.includes("16")')
    assert.equal(await js(query('.plugin-preview .diff strong')+'.textContent.trim()'),address(item))
    await js(query('.plugin-preview .actions-row button:last-child')+'.click()')
    await wait(query('.library [data-object] i'))
    console.log('PASS plugin preview',address(item))
  }finally{win.destroy()}
}
app.whenReady().then(run).then(()=>app.exit(),error=>{console.error(error);app.exit(1)})
