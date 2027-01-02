'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const compiled = path.resolve(__dirname,'../..',process.env.ML_KERNEL_OUT || 'dist-electron')
const { desktopChannels,invoke,validate,isChannel,closeResponse } = require(path.join(compiled,'composition/ipc'))
const { diagnostic,display } = require(path.join(compiled,'i18n'))
const id = '7d1f5186-93c0-44c4-82c3-ee96629ce882'
const hash = 'a'.repeat(64)
const target = 'bedrock:test'
const file = 'BP/items/test.json'
const folder = 'D:\\Examples'
const settings = { name:'Atoll',type:'附加包',version:'1.26.70',kind:'ice',namespace:'demo',experiments:{betaApis:true} }
const move = [[{path:file,hash,destination:'BP/items/next.json'}],{imports:null,atlas:hash,terrain:null,tree:hash}]
const samples = {
  plugins:[{type:'list'}],pluginAction:[id,{type:'run',command:'ext:demo.stack/limit',path:file,revision:1,hash,text:'{}'}],
  scriptReference:[{version:'1.26.70'}],
  agent:[{type:'info'}],runtime:[id,{type:'current'}],pickRuntimeFolder:[id,target],
  saveRuntimeLog:[id,{run:id,target,started:0,lines:[{
    origin:'runtime',time:'10:00:00',source:'game',message:{key:'errors.failed'},level:'info',
  }]}],language:[id,{type:'start'}],systemLanguages:[],setInterfaceLocale:['en-US'],
  defaultFolder:[],setDefaultFolder:[null],setZoom:[100],pickFolder:['target'],pickPackage:[],
  projectTarget:[folder,'A',[]],revealFolder:[folder],setTheme:['dark'],windowCommand:['maximize'],
  startupProject:[],pickProjectZip:[],importProject:[id,{folder,name:'Atoll'}],recentProjects:[],changeRecent:[folder,'unfavorite'],removeRecent:[[folder]],
  createProject:[folder,settings,undefined,undefined],openProject:[folder],editProject:[folder,hash,settings],
  closeProject:[id],projectHistory:[id,'undo'],projectBuild:[id,{type:'build',profile:'release'}],
  listResources:[id],lootResources:[id],stockItemPreview:[id,'minecraft:stick'],
  importOriginal:[id,{kind:'item',source:'{}',stem:'test'}],catalog:[id],references:[id,{paths:[file]}],
  moveAssets:[id,...move],reviewMove:[id,...move],languageSync:[id,'bp','sync',undefined],
  saveLanguages:[id,{hashes:{},locales:['en_US'],cells:[]}],projectLocalization:[id],
  projectLanguageSync:[id,'sync',undefined],saveProjectLocalization:[id,{revision:1,locales:['en-US'],newKeys:[],cells:[{row:id,locale:'en-US',value:'Name'}]}],organize:[id,{op:'new',name:'A',parent:'',panel:'assets'},hash],
  createContent:[id,{kind:'item',id:'demo:shell',language:'js',name:'Shell'}],
  copySubpack:[id,'test','RP/textures/test.png',hash,hash],
  importAssets:[id,[{autoName:true,input:{name:'x.png',stem:'x',options:{kind:'texture',folder:'items'},batch:id,data:'ABCD',importsHash:null}}]],
  importAsset:[id,{name:'x.png',stem:'x',options:{kind:'texture',folder:'items'},data:'ABCD',importsHash:null}],
  originalAsset:[id,file,hash],updateAttachment:[id,{id:'demo:gem',expected:null}],
  previewCache:[id,hash+'.mesh',new Uint8Array([255])],registerIcon:[id,file,hash,true],
  registerTerrain:[id,file,null,undefined],changeAsset:[id,file,hash,null,null,null,null],
  exportPackage:[id,'1.26.70','addon',hash],checkPackage:[id,'1.26.70',true,undefined],
  exportItems:[id,'1.26.70',['bedrock','fabric','forge','neoforge']],
  changePlatforms:[id,{revision:1,ids:[id],preview:true,setting:{scope:'common'}}],
  previewScene:[id,{type:'atlas',names:['minecraft:air']}],worldScene:[id,{type:'draft',id:hash,hash:null,edits:[]}],
  readPixels:[id,'RP/textures/test.png'],savePixels:[id,'RP/textures/test.png',hash,new Uint8Array(4)],
  readDocument:[id,file],scriptImports:[id,'export {}'],saveScripts:[id,[{path:file,hash,content:''},{path:'BP/scripts/main.js',hash,content:''}]],
  saveDocument:[id,file,'{}',hash,undefined],
}

test('every invokable Desktop operation has an argument validator and accepts its existing preload shape',()=>{
  assert.deepEqual([...desktopChannels].sort(),Object.keys(samples).sort())
  const calls = []
  const api = Object.fromEntries(desktopChannels.map(name=>[name,(...args)=>calls.push([name,...args])]))
  for(const [name,args] of Object.entries(samples)) {
    assert.equal(isChannel(name),true)
    invoke(api,name,args)
    assert.deepEqual(calls.at(-1),[name,...args])
    assert.throws(()=>invoke(api,name,[...args,undefined,undefined,undefined,undefined]))
    if (args.length) assert.throws(()=>invoke(api,name,[]))
  }
  for(const name of ['constructor','__proto__','shell','scriptManual','nativeAssetPath','onAgent','onRuntime']) {
    assert.equal(isChannel(name),false)
    assert.throws(()=>invoke(api,name,[]))
  }
  assert.equal(calls.length,desktopChannels.length)
  assert.equal(closeResponse([42,'released']),true)
  assert.equal(closeResponse([42,'close']),false)
  assert.equal(closeResponse([42,'released',true]),false)
})

test('provider switch only accepts boolean state and excludes disabled models from selection',()=>{
  const {profileAvailable}=require(path.join(compiled,'agent/protocol'))
  const toggle=enabled=>validate('agent',[{type:'setProviderEnabled',id,enabled}])
  toggle(false)
  toggle(true)
  for(const value of [undefined,null,'false',0])assert.throws(()=>toggle(value))
  for(const profile of [{vendor:'compatible',keyed:false},{vendor:'deepseek',keyed:true}]){
    assert.equal(profileAvailable(profile),true)
    assert.equal(profileAvailable({...profile,providerEnabled:false}),false)
    assert.equal(profileAvailable({...profile,providerEnabled:true}),true)
  }
  assert.equal(profileAvailable({vendor:'deepseek',keyed:false,providerEnabled:true}),false)
})

test('IPC refuses unknown variants, authority claims, malformed data, accessors and out-of-range arrays before dispatch',()=>{
  const offer=samples.importAssets[1][0]
  const changed=patch=>({...offer,input:{...offer.input,...patch}})
  const cases = [
    ['scriptReference',[{version:'1.26.70',file:'outside'}]],
    ['importProject',['folder']],['importProject',['zip',folder]],['pickProjectZip',[folder]],
    ['importProject',[id,{folder,name:'Atoll',source:file}]],
    ['agent',[{type:'mcp',action:'connect',id,command:'node'}]],
    ['agent',[{type:'mcp',action:'save',draft:{name:'x',transport:'stdio',command:'node',shell:true}}]],
    ['agent',[{type:'mcp',action:'toggle',id,tool:'echo',enabled:'true'}]],
    ['importAssets',[id,[]]], ['importAssets',[id,Array(33).fill(offer)]],
    ['importAssets',[id,[{...offer,autoName:'true'}]]],
    ['importAssets',[id,[changed({batch:undefined})]]],
    ['importAssets',[id,[changed({replace:{path:file,hash}})]]],
    ['importAssets',[id,[offer,changed({batch:id.replace(/^7/,'9')})]]],
    ['importAssets',[id,[offer,changed({importsHash:hash})]]],
    ['importAssets',[id,[offer,changed({virtualParent:'entity'})]]],
    ['importAssets',[id,[offer,changed({data:'AAAA'.repeat(8*1024*1024)})]]],
    ['projectBuild',[id,{type:'clear',destination:folder}]],['projectBuild',[id,{type:'select'}]],
    ['projectLocalization',[id,{pack:'rp'}]],['projectLanguageSync',[id,'sync','bad']],
    ['saveProjectLocalization',[id,{revision:1,locales:['en_US'],newKeys:[],cells:[]}]],
    ['saveProjectLocalization',[id,{revision:1,locales:['en-US'],newKeys:[],cells:[{row:'../bad',locale:'en-US',value:'x'}]}]],
    ['saveProjectLocalization',[id,{revision:1,locales:['en-US'],newKeys:[],cells:[],pack:'rp'}]],
    ['projectHistory',[id,'save']],['runtime',[id,{type:'run',target,inputs:[],shell:'cmd'}]],
    ['runtime',[id,{type:'stop'}]],['agent',[{type:'start',session:id,approved:true}]],
    ['agent',[{type:'pcm',session:id,take:id,samples:new Float32Array([NaN])}]],
    ['language',[id,{type:'query',id:4,version:0,path:file,method:'shell'}]],
    ['organize',[id,{op:'delete',folders:[]},null]],['importAsset',[id,{name:'bad',path:folder}]],
    ['readDocument',[id,'../foo']],['readDocument',[id,folder]],['saveDocument',[id,file,'{}','bogus']],
    ['readPixels',[id,'../bad.png']],['savePixels',[id,file,null,new Uint8Array(4)]],
    ['savePixels',[id,file,hash,new Uint8Array(3)]],['worldScene',[id,{type:'png',data:'data:image/png;base64,'}]],
    ['setZoom',[151]],['pickFolder',['write']],['removeRecent',[new Array(30001).fill(folder)]],
    ['references',[id,{paths:new Array(2)}]],['worldScene',[id,{type:'draft',id:hash,edits:new Array(131073).fill([])}]],
    ['previewScene',[id,{type:'atlas',names:new Array(513).fill('minecraft:air')}]],
  ]
  const loop = {}; loop.value = loop
  cases.push(['agent',[loop]])
  let ran = false
  const getter = Object.defineProperty({},'type',{enumerable:true,get(){ran=true;return 'info'}})
  cases.push(['agent',[getter]])
  for(const [name,args] of cases) {
    const api = {[name](){ran=true}}
    assert.throws(()=>invoke(api,name,args),error=>{
      const detail = diagnostic(error)
      assert.equal(detail.key,'errors.invalidRequest',name)
      assert.ok(detail.params.field.startsWith(name))
      assert.ok(display(detail,'zh-CN').includes(name))
      assert.ok(display(detail,'en-US').includes(name))
      return true
    })
  }
  assert.equal(ran,false)
})

test('IPC accepts existing world edits, agent replies, runtime controls and language variants',()=>{
  validate('agent',[{type:'speech',action:'enable',enabled:true}])
  validate('agent',[{type:'mcp',action:'save',draft:{name:'local',transport:'stdio',command:'node',args:['service.js'],env:{VALUE:null}}}])
  validate('agent',[{type:'mcp',action:'save',draft:{name:'remote',transport:'http',url:'https://example.org/mcp',headers:{Authorization:null}}}])
  validate('agent',[{type:'start',session:id,thread:id,mode:'react',goal:'Look',profile:'',attachments:[],permission:'readOnly'}])
  validate('agent',[{type:'document',session:id,id,document:{handle:id,disk:hash,path:file,text:'',revision:1,dirty:false,active:true,locked:false}}])
  validate('language',[id,{type:'change',path:file,version:1,changes:[{text:'{}'}]}])
  validate('runtime',[id,{type:'configure',target,version:'1.26.70',settings:{dependencies:[],world:'new'}}])
  validate('runtime',[id,{type:'stop',run:id}])
  validate('worldScene',[id,{type:'draft',id:hash,edits:[[0,4,65,4,{name:'minecraft:air',states:{},version:18095650}]]}])
  validate('worldScene',[id,{type:'structure',volume:{
    origin:[0,0,0],size:[1,1,1],palette:[],cells:new Uint16Array(1),locked:new Uint8Array(1),
  }}])
})
