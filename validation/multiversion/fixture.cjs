const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {nativeWorkspace}=require('../../dist-electron/workspace')
const {javaVersions}=require('../../dist-electron/application/itemTargets')
const {root}=require('../../runtime-java/portable/prepare.cjs')
async function fixture(folder,dimensions){
  const app=nativeWorkspace(folder,new Set([folder]),new Set(),()=>{})
  const {api}=app,version='1.26.70'
  try{
    const {id,project}=await api.createProject(folder,{kind:'ice',name:'Sugar',type:'附加包',namespace:'mlsugar',version,defaultScope:'common'})
    await api.createContent(id,{kind:'item',id:'mlsugar:berry',name:'Candy',itemPreset:'food',language:'js'})
    for(const kind of ['entity','block','recipe','trade','loot',...dimensions?['biome','dimension']:[]]){
      const file=await api.createContent(id,{kind,name:'Sunny',id:['trade','loot'].includes(kind)?'event':'mlsugar:'+kind+'1',language:'ts',
        creationScope:'common',...kind==='entity'?{entityPreset:'friendly',withClient:true}:{},
        ...kind==='recipe'?{recipe:'shaped',recipeExample:true}:{}})
      if(kind==='trade'||kind==='loot'){
        const doc=await api.readDocument(id,file)
        const content=kind==='trade'?{tiers:[{trades:[{wants:[{item:'minecraft:emerald',quantity:2}],gives:[{item:'mlsugar:berry',quantity:3}],max_uses:9}]}]}:
          {pools:[{rolls:1,entries:[{type:'item',name:'mlsugar:berry',weight:1}]}]}
        assert.equal((await api.saveDocument(id,file,JSON.stringify(content),doc.hash)).status,'saved')
      }
    }
    const model={format_version:'1.12.0','minecraft:geometry':[{description:{identifier:'geometry.sunny',texture_width:16,texture_height:16},
      bones:[{name:'root',pivot:[0,6,0],cubes:[{origin:[-6,0,-3],size:[12,12,6],uv:[0,0]}]}]}]}
    const animation={format_version:'1.8.0',animations:{'animation.sunny.wave':{loop:true,animation_length:1,
      bones:{root:{rotation:{'0':[0,0,0],'0.5':[0,65,0],'1':[0,0,0]}}}}}}
    for(const [kind,asset] of Object.entries({model,animation})){
      await api.importAsset(id,{name:kind+'.json',stem:'demo_'+kind,options:{kind,folder:''},
        data:Buffer.from(JSON.stringify(asset)).toString('base64'),importsHash:(await api.catalog(id)).importsHash})
    }
    const catalog=await api.catalog(id)
    const ref=kind=>catalog.platforms.find(r=>r.kind===kind&&(kind!=='texture'||r.path.includes('/items/'))).id
    const bind=async(kind,links)=>api.changePlatforms(id,{revision:(await api.catalog(id)).platformRevision,
      ids:[ref(kind)],setting:{scope:'common',links},preview:false})
    if(dimensions)await bind('dimension',{biome:ref('biome')})
    await bind('entity',{model:ref('model'),texture:ref('texture'),animation:ref('animation'),loot:ref('loot')})
    await api.createContent(id,{kind:'entity',id:'mlsugar:blank',name:'Blank',language:'ts',creationScope:'java',entityPreset:'empty'})
    return {app,id,version,project:project.path}
  }catch(e){await app.dispose();throw e}
}
async function main(){
  const {app,id,version,project}=await fixture(fs.mkdtempSync(root+'/fixture-'),true)
  console.log('PROJECT',project)
  try{
    for(const v of javaVersions){
      const pin=require('../../dist-electron/application/itemTargets').javaTarget(v)
      if(pin.scripts)continue
      const batch=await app.prepareItems(id,version,Object.keys(pin.loaders),v)
      assert.deepEqual(batch.issues,[])
      for(const f of batch.files){
        const dir=root+'/loaders/'+f.target+'-'+v
        fs.mkdirSync(dir,{recursive:true})
        console.log(f.name,f.bytes.length)
        fs.writeFileSync(dir+'/project.jar',f.bytes)
      }
    }
  }finally{await app.dispose()}
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1})
module.exports={fixture}
