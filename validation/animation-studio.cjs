// Run after npm run build with electron validation/animation-studio.cjs.
// Exercise the real workbench, document history and WebGL canvas in a private project.
const {app,Menu}=require('electron')
const {strict:assert}=require('node:assert')
const fs=require('node:fs'),path=require('node:path')
const {PNG}=require('pngjs')
const {createMainWindow,entry}=require('../dist-electron/window')
const {nativeWorkspace}=require('../dist-electron/workspace')
const output=path.join(__dirname,'.output','timeline')
fs.mkdirSync(output,{recursive:true})
const root=fs.mkdtempSync(path.join(output,'test-'))
const data=path.join(root,'profile')
fs.mkdirSync(data)
app.setPath('userData',data)
app.commandLine.appendSwitch('force-device-scale-factor','1')
app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion')
app.commandLine.appendSwitch('disable-background-timer-throttling')
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))

async function fixture(){
  const workspace=nativeWorkspace(root,new Set([root]),new Set(),()=>{})
  const session=await workspace.api.createProject(root,{kind:'ice',name:'Studio',type:'附加包',namespace:'studio',version:'1.26.70',defaultScope:'common'})
  const dir=session.project.path
  const files=[]
  function save(file,value) {
    const name=path.basename(file)
    const kind=file.startsWith('models')?'model':file.startsWith('textures')?'texture':'animation'
    files.push({name,stem:name.split('.')[0],options:{kind,folder:''},
      data:(Buffer.isBuffer(value)?value:Buffer.from(JSON.stringify(value,null,2))).toString('base64')})
  }
  // An articulated survey robot. Color swatches on one sheet make visual
  // regressions in target association and UV orientation easy to spot.
  const tex=new PNG({width:128,height:128})
  const colors=[0xe5a13b,0x284359,0xece2b8,0x51cebc,0x122233,0xc15d35]
  for(let j=0;j<128;j++)for(let i=0;i<128;i++){
    const c=colors[Math.min(colors.length-1,Math.floor(j/20))]
    tex.data.writeUInt32BE(c*256+255,4*(128*j+i))
  }
  const cube=(origin,size,color)=>({origin,size,uv:[0,color*20]})
  const zero=[0,0,0],bones=[
    {name:'root',pivot:[0,6,0],cubes:[cube([-5,4,-3],[10,7,6],0),cube([-4,5,-3.5],[8,4,1],2),cube([-2,6,-4],[4,2,1],1)]},
    {name:'head',parent:'root',pivot:[0,11,0],cubes:[cube([-6,11,-4],[12,8,8],0),cube([-5,12,-4.5],[10,6,1],4),
      cube([-3.5,14,-5],[2,3,1],3),cube([1.5,14,-5],[2,3,1],3),cube([-4,19,-2],[8,1,4],2)]},
    {name:'antenna',parent:'head',pivot:[2,19,0],cubes:[cube([1.5,19,-.5],[1,4,1],1),cube([1,22,-1],[2,2,2],5)]},
  ]
  for(const side of [-1,1]){
    const name=side<0?'left':'right'
    bones.push({name:name+'_arm',parent:'root',pivot:[side*6,10,0],cubes:[
      cube([side*6.5-1.5,5,-1.5],[3,5,3],1),cube([side*6.5-2,8,-2],[4,3,4],2),cube([side*6.5-2,3,-2],[4,3,4],5)]})
    bones.push({name:name+'_foot',parent:'root',pivot:[side*3,5,0],cubes:[
      cube([side*3-1.5,0,-1.5],[3,4,3],1),cube([side*3-2,0,-3],[4,2,5],0)]})
  }
  save('textures/entity/survey.png',PNG.sync.write(tex))
  save('models/entity/survey.geo.json',{format_version:'1.12.0','minecraft:geometry':[
    {description:{identifier:'geometry.survey',texture_width:128,texture_height:128},bones}]})
  save('animations/survey.animation.json',{format_version:'1.8.0',animations:{
    'animation.survey.idle':{animation_length:2,loop:true,bones:{
      root:{rotation:{0:zero,'0.5':[0,-25,0],'1.5':[0,18,0],2:zero}},
      head:{position:{0:zero,'0.5':[0,1,0],2:zero},rotation:{0:zero,1:[0,0,15],2:zero}},
      antenna:{scale:{0:[1,1,1],1:[1,1.2,1],2:[1,1,1]}},
      left_arm:{rotation:{0:zero,1:[0,0,35],2:zero}},
    }}}})
  if(process.env.ML_LANTERN_RP)for(const file of ['animations/mythic.animation.json','models/entity/mythic.geo.json','textures/entity/modellab/mythic.png']) {
    save(file,fs.readFileSync(path.join(process.env.ML_LANTERN_RP,file)))
  }
  for(const file of files)await workspace.api.importAsset(session.id,{...file,importsHash:(await workspace.api.catalog(session.id)).importsHash})
  console.log((await workspace.api.catalog(session.id)).objects.map(o=>o.path).join('\n'))
  await workspace.dispose()
  return dir
}
let page
async function run(){
  Menu.setApplicationMenu(null)
  const dir=await fixture()
  const win=createMainWindow({path:dir,data,request:'timeline',parent:process.pid,headless:false})
  win.setContentSize(1510,920)
  page=win.webContents
  page.setBackgroundThrottling(false)
  page.on('console-message',details=>{if(['warning','error'].includes(details.level))console.log(details.message.slice(0,500))})
  await win.loadURL(entry)
  page.debugger.attach('1.3')
  const send=(name,data)=>page.debugger.sendCommand(name,data)
  const js=s=>page.executeJavaScript(s,true)
  const drawn=()=>js('new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))')
  const query=s=>'document.querySelector('+JSON.stringify(s)+')'
  async function until(expr,label=expr,ms=15000) {
    const end=Date.now()+ms
    while(Date.now()<end){ if(await js('!!('+expr+')'))return;await delay(60) }
    throw new Error('Timeout '+label)
  }
  async function shot(name){
    await delay(310)
    await drawn()
    await page.capturePage()
    await drawn()
    fs.writeFileSync(path.join(output,name+'.png'),(await page.capturePage()).toPNG())
  }
  async function point(selector,u=.5,v=.5){
    const {x,y,width,height}=await js(query(selector)+'.getBoundingClientRect().toJSON()')
    return {x:x+u*width,y:y+v*height}
  }
  async function mouse(type,p,button='left',modifiers=0) {
    const scale=page.getZoomFactor()
    await send('Input.dispatchMouseEvent',{x:p.x*scale,y:p.y*scale,type,button,modifiers,
      buttons:type==='mouseReleased'||button==='none'?0:button==='middle'?4:button==='left'?1:2,clickCount:type==='mouseMoved'?0:1})
  }
  const hover=p=>mouse('mouseMoved',p,'none')
  async function click(selector,button='left',modifiers=0) {
    const p=typeof selector==='string'?await point(selector):selector
    await hover(p)
    await mouse('mousePressed',p,button,modifiers)
    await mouse('mouseReleased',p,button,modifiers)
    await delay(90)
  }
  async function drag(a,b,modifiers=0,button='left'){
    await hover(a)
    await mouse('mousePressed',a,button,modifiers)
    for(let i=1;i<=5;i++)await mouse('mouseMoved',{x:a.x+(b.x-a.x)*i/5,y:a.y+(b.y-a.y)*i/5},button,modifiers)
    await mouse('mouseReleased',b,button,modifiers)
    await delay(100)
  }
  async function key(letter,modifiers=0){
    for(const type of ['keyDown','keyUp'])await send('Input.dispatchKeyEvent',{type,modifiers,key:letter,
      code:'Key'+letter.toUpperCase(),windowsVirtualKeyCode:letter.toUpperCase().charCodeAt(0)})
    await delay(140)
  }
  async function openFile(name){
    const search='.library .search input'
    await until(query(search))
    await js('(()=>{const el='+query(search)+';el.value='+JSON.stringify(name)+';el.dispatchEvent(new Event("input",{bubbles:true}))})()')
    await until(query('[data-object$="'+name+'"]'))
    await js(query(search)+'.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}))')
  }
  await openFile('survey.animation.json')
  await until(query('.lanes .keyframe'))
  const canvas='.viewport canvas[data-selected-bone]'
  const tool=name=>'.tool-dock [data-voxel="'+name+'"]'
  const active=name=>until(query(tool(name)+'[aria-pressed=true]'))
  const track=(name,ch)=>'[data-track-bone="'+name+'"][data-channel="'+ch+'"]'
  const rotation=track('root','rotation'),position=track('head','position')
  const marker=(lane,time)=>lane+' [data-time="'+time+'"]'
  const menu=action=>'.timeline-menu [role=menuitem][data-action="'+action+'"]:not(:disabled)'
  const selected=()=>js('document.querySelectorAll(".keyframe[aria-pressed=true]").length')
  const zoom=()=>js('Number('+query('.lanes')+'.dataset.zoom)')
  await until(query(canvas)+'?.width>310','rendered canvas')
  await js(query('.library .search input')+'.value="";'+query('.library .search input')+'.dispatchEvent(new Event("input",{bubbles:true}))')
  async function timeline(){
    await click(tool('select'))
    await active('select')
    await click(marker(rotation,.5))
    await active('rotation')
    assert.equal(await selected(),1)
    await shot('rotate')
    await click(marker(position,.5),'left',2)
    await active('position')
    assert.equal(await selected(),2)
    await click(marker(rotation,.5),'right')
    await until(query(menu('copy')))
    assert.equal(await selected(),2)
    await active('rotation')
    await until('!document.querySelector(".timeline-menu .l-pop-enter-active")','menu enter')
    await hover(await point(menu('copy')))
    await shot('menu')
    await click(menu('interpolation'))
    await until(query(menu('catmullrom')))
    await click(menu('catmullrom'))
    await until('document.querySelectorAll(".keyframe[data-interpolation=catmullrom]").length===2','batch interpolation')
    await until(query('.frame-fields .interpolation select')+'.value==="catmullrom"','multi-key inspector')
    await key('z',2)
    await until('!document.querySelector(".keyframe[data-interpolation=catmullrom]")','atomic undo')
    const lane=await point(rotation+' .lane')
    await click(lane,'right')
    await until(query(menu('insert-rotation')))
    await click(menu('insert-rotation'))
    await until(query(marker(rotation,1)))
    await click(marker(rotation,1),'right')
    await click(menu('delete'))
    await until('!'+query(marker(rotation,1)))
    await click(marker(rotation,.5),'right')
    await click(menu('copy'))
    await click(lane,'right')
    await click(menu('paste'))
    await until(query(marker(rotation,1)))
    assert.equal(await js('Number('+query('.frame-fields [data-component=post1] input')+'.value)'),-25)
    await key('z',2)
    await click(await point('[data-bone=root] .lane'),'right')
    await until(query(menu('insert-scale')))
    await click(menu('insert-scale'))
    await until(query(marker(track('root','scale'),1)),'create channel on bone row')
    await active('scale')
    await click(track('root','scale')+' .channel','right')
    await click(menu('removeTrack'))
    await until('!'+query(track('root','scale')))
    console.log('context, interpolation, insert, delete and undo OK')
    const p=await point(marker(rotation,.5)),q=await point(marker(position,.5))
    await drag({x:p.x-22,y:p.y-8},{x:q.x+24,y:q.y+8},8)
    assert.equal(await selected(),2)
    await key('d',2)
    await until(query(marker(rotation,.55))+'&&'+query(marker(position,.55)),'duplicate group')
    await key('z',2)
    await until('!'+query(marker(position,.55)))
    await click('[data-zoom-step=in]')
    assert.equal(await zoom(),1.5)
    await click('[data-transport=fit]')
    const end=await point('[data-edge=end]')
    await drag(end,{x:end.x-193,y:end.y})
    assert.ok(await zoom()>1.1)
    await shot('zoom')
    const mid=await point('.overview .window')
    await drag(mid,{x:mid.x+80,y:mid.y})
    assert.ok(await js(query('.lanes')+'.scrollLeft')>10)
    await click('[data-transport=fit]')
    const before=await point(marker(rotation,.5))
    const ruler=await point('.ruler')
    await send('Input.dispatchMouseEvent',{type:'mouseWheel',x:before.x*page.getZoomFactor(),y:ruler.y*page.getZoomFactor(),deltaX:0,deltaY:-160})
    await until(query('.lanes')+'.dataset.zoom>1')
    await delay(100)
    assert.ok(Math.abs(before.x-(await point(marker(rotation,.5))).x)<2)
    await click('[data-transport=fit]')
    console.log('box select, duplicate, overview and ruler zoom OK')
    await click('.zoom-slider input')
    assert.ok(await zoom()>2)
    await click('[data-transport=fit]')
  }
  // A hover samples the actual Three raycaster. Commit using real captured
  // pointer events, including a nested pose under a rotated parent.
  async function handle(mode,axis='Y') {
    await drawn()
    const p=await js('(()=>{const el='+query(canvas)+',r=el.getBoundingClientRect();'+
      'for(let d=0;d<170;d+=8)for(let i=-d;i<=d;i+=8)for(const [dx,dy] of [[i,-d],[i,d],[-d,i],[d,i]]){'+
      'const x=r.x+r.width/2+dx,y=r.y+r.height/2+dy;'+
      'el.dispatchEvent(new PointerEvent("pointermove",{bubbles:true,clientX:x,clientY:y}));'+
      'if(el.dataset.gizmo==="'+mode+'-'+axis+'")return {x,y}}})()')
    assert.ok(p,'pick '+mode+'-'+axis)
    return p
  }
  async function gizmo(){
    await click(marker(position,.5))
    await active('position')
    const postY='.frame-fields [data-component="post1"] input'
    const value=()=>js('Number('+query(postY)+'.value)')
    const initial=await value()
    assert.equal(initial,1)
    const y=await handle('translate')
    await drag(y,{x:y.x,y:y.y-46})
    assert.notEqual(await value(),initial)
    console.log('Gizmo position Y',initial,'->',await value())
    await key('z',2)
    await until('Number('+query(postY)+'.value)===1','undo 3D gesture')
    await click(marker(rotation,.5))
    await active('rotation')
    const ring=await handle('rotate')
    await drag(ring,{x:ring.x+44,y:ring.y-4},2)
    assert.notEqual(await value(),-25)
    console.log('Gizmo rotation Y -25 ->',await value())
    await key('z',2)
    await until('Number('+query(postY)+'.value)===-25','undo rotation')
    await click(marker(position,.5))
    await click(tool('scale'))
    await active('scale')
    const size=await handle('scale')
    await drag(size,{x:size.x,y:size.y-34})
    await until(query(marker(track('head','scale'),.5)),'created scale key')
    console.log('Gizmo scale Y',await value())
    await key('z',2)
    await until('!'+query(marker(track('head','scale'),.5)))
  }
  async function switchAndPlay(){
    await click(marker(track('head','rotation'),1))
    await click(tool('wire'))
    await shot('wire')
    await click(tool('wire'))
    await click(tool('focus'))
    await delay(450)
    await shot('focus')
    await js('Array.from(document.querySelectorAll(".camera button")).at(-1).click()')
    await click('[data-zoom-step=in]')
    assert.equal(await zoom(),1.5)
    assert.equal(await selected(),1,'selected before model switch')
    await click(tool('cube'))
    await until(query('.model-inspector'))
    await active('rotation')
    await delay(550)
    await shot('geometry')
    await handle('rotate')
    await openFile('survey.animation.json')
    await until(query('.lanes .keyframe'))
    assert.equal(await zoom(),1.5)
    assert.equal(await js(query(canvas)+'.dataset.selectedBone'),'head')
    assert.equal(await selected(),1,'selected after model switch')
    assert.equal(await js('Number('+query('.time-input input')+'.value)'),1)
    await click('[data-transport=fit]')
    await click('[data-transport=play]')
    await until(query('[data-transport=pause]'))
    await until('Number('+query('.time-input input')+'.value)>0')
    await shot('play')
    await click('[data-transport=pause]')
    await until(query('[data-transport=play]'))
    console.log('Shared tools, model and playback OK')
    win.setContentSize(900,680)
    await delay(420)
    await shot('narrow')
    const fitBar=await js('(()=>{const el='+query('.transport')+';return [el.scrollWidth,el.clientWidth]})()')
    console.log('narrow toolbar',fitBar)
    assert.ok(fitBar[0]<=fitBar[1]+1)
  }
  async function dense() {
    await js('document.documentElement.dataset.theme="light"')
    win.setContentSize(1570,960)
    await openFile('mythic.animation.json')
    await until(query(canvas)+'.getAttribute("aria-description")?.includes("mythic")')
    await js(query('.library .search input')+'.value="";'+query('.library .search input')+'.dispatchEvent(new Event("input",{bubbles:true}))')
    await drawn()
    await click('.keyframe')
    await until(query('.frame-fields'),'first dense key')
    await active('position')
    await click(track('b_neck','rotation')+' .keyframe:nth-child(8)')
    await active('rotation')
    assert.equal(await js(query(canvas)+'.dataset.selectedBone'),'b_neck')
    assert.equal(await selected(),1)
    await drawn()
    await shot('mythic')
    const total=Object.values(JSON.parse(fs.readFileSync(path.join(process.env.ML_LANTERN_RP,'animations/mythic.animation.json'))).animations)[0]
    const keys=Object.values(total.bones).flatMap(b=>Object.values(b)).reduce((n,channel)=>n+(Array.isArray(channel)?1:Object.keys(channel).length),0)
    const count=await js('document.querySelectorAll(".keyframe").length')
    assert.ok(count>0&&count<keys)
    console.log('dense rig',count,'mounted of',keys,'keys')
    await js('Array.from(document.querySelectorAll(".track")).at(-1).scrollIntoView({block:"center"})')
    await drawn()
    await until('Array.from(document.querySelectorAll(".track")).at(-1).querySelector(".lane:not(.offscreen) .keyframe")','last track visible')
  }
  if(!process.argv.includes('--dense-only')){
    await timeline()
    await gizmo()
    await switchAndPlay()
  }
  if(process.env.ML_LANTERN_RP)await dense()
}
app.whenReady().then(run).then(()=>{console.log('Animation studio OK');app.exit(0)}).catch(async error=>{
  console.error(error)
  if(page&&!page.isDestroyed()){
    console.log(await page.executeJavaScript('document.body.innerText.slice(0,600)').catch(()=>''))
    fs.writeFileSync(path.join(output,'failure.png'),(await page.capturePage()).toPNG())
  }
  app.exit(1)
})
