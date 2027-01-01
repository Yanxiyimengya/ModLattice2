import { zipSync } from 'fflate';
import { compatible, fabricApi, gameVersion, itemProfile, loaderVersions, runtimeVersion,
  type PortableContent, type Loader } from '../../application/itemTargets';
import { createBuilder, type ProjectSnapshot } from '../../kernel';
import { digest, nodeHost } from '../../hosts/node';
import { failure } from '../../i18n';
import {brotliDecompressSync} from 'node:zlib';
import classes from './classes.json';

type Entries=Record<string,Uint8Array>;
const runtimeId='modlattice_items';
const json=(value:unknown)=>Buffer.from(JSON.stringify(value));
const archive=(entries:Entries)=>zipSync(entries,{mtime:new Date(2000,0,1),level:6});
const entry='org.modlattice.items.FabricItems';

function metadata(loader:Loader,id:string,runtime:boolean):Entries {
  if(loader==='fabric')return {'fabric.mod.json':json({
    schemaVersion:1,id,version:runtimeVersion,name:id,
    depends:{minecraft:gameVersion,java:'>=21',fabricloader:'>='+loaderVersions.fabric,
      'fabric-api':'>='+fabricApi,...runtime?{}:{[runtimeId]:runtimeVersion}},
    ...runtime?{mixins:['modlattice.player.json'],entrypoints:{main:[entry],client:[entry+'$Client']}}:{jars:[{file:'META-INF/jars/'+runtimeId+'.jar'}]}
  })};
  const neo=loader==='neoforge';
  const dependencies:Record<string,string>={minecraft:gameVersion,[loader]:loaderVersions[loader]};
  if(!runtime)dependencies[runtimeId]=runtimeVersion;
  const toml=[
    'modLoader="'+(runtime?'javafml':'lowcodefml')+'"',
    'loaderVersion="[1,)"','license="All Rights Reserved"','[[mods]]',
    'modId="'+id+'"','version="'+runtimeVersion+'"','displayName="'+id+'"',
    ...(neo&&runtime?['[[mixins]]','config="modlattice.player.json"']:[]),
    ...Object.entries(dependencies).flatMap(([mod,version])=>[
      '[[dependencies.'+id+']]','modId="'+mod+'"',neo?'type="required"':'mandatory=true',
      'versionRange="['+version+']"','ordering="NONE"','side="BOTH"'
    ])
  ];
  return {['META-INF/'+(neo?'neoforge.':'')+'mods.toml']:Buffer.from(toml.join('\n')+'\n'),
    'pack.mcmeta':json({pack:{pack_format:46,description:id}})};
}

// Trusted editor payload only. Decode on the first Java build, then keep
// the runtime JAR and its build key independent of project content.
type Classes=Record<Loader,Record<string,string>>;
export const decodeRuntime=():Classes=>JSON.parse(brotliDecompressSync(Buffer.from(classes.packed,'base64')).toString());
let bytecode:Classes|undefined;
const runtimes=new Map<Loader,{files:Entries;version:string}>();
function bridge(loader:Loader){
  const cached=runtimes.get(loader);
  if(cached)return cached;
  bytecode??=decodeRuntime();
  const code=metadata(loader,runtimeId,true);
  code['modlattice.player.json']=json({required:true,minVersion:'0.8',compatibilityLevel:'JAVA_21',
    package:'org.modlattice.items.mixin',
    mixins:['ExplosionMixin','ProjectileMixin',...loader==='fabric'?['FabricPlacementMixin']:[]],client:['PlayerPoseMixin']});
  if(loader==='forge')code['META-INF/MANIFEST.MF']=Buffer.from('Manifest-Version: 1.0\r\nMixinConfigs: modlattice.player.json\r\n\r\n');
  for(const [name,data] of Object.entries(bytecode[loader])){
    const bytes=Buffer.from(data,'base64');
    if(!name.endsWith('.class')||bytes.length<8||bytes.readUInt32BE(0)!==0xcafebabe||bytes.readUInt16BE(6)!==65)
      throw failure('native.outputChanged');
    code[name]=bytes;
  }
  for(const cls of ['Effect','Visuals','PlayerPoses','mixin/PlayerPoseMixin','mixin/ExplosionMixin','mixin/ProjectileMixin','ScriptCommands','ScriptHooks','ScriptVM']){
    if(!code['org/modlattice/items/'+cls+'.class'])throw failure('native.outputChanged');
  }
  const path='META-INF/'+(loader==='fabric'?'jars':'jarjar')+'/'+runtimeId+'.jar';
  const files:Entries={[path]:archive(code)};
  if(loader!=='fabric')files['META-INF/jarjar/metadata.json']=json({jars:[{
    identifier:{group:'org.modlattice',artifact:runtimeId},
    version:{range:'['+runtimeVersion+']',artifactVersion:runtimeVersion},path,isObfuscated:false
  }]});
  const runtime={files,version:'content.9/'+digest(files[path])};
  runtimes.set(loader,runtime);
  return runtime;
}

function assemble(loader:Loader,content:PortableContent) {
  const {namespace:ns,items,recipes,families}=content;
  const files:Entries={...metadata(loader,ns,false),...bridge(loader).files,...families.files};
  const assets='assets/'+ns+'/';
  const locales=new Map<string,Record<string,string>>();
  const {blocks,entities,particles,trades}=families;
  if(Object.keys(families.labels).length)locales.set('en_us',{...families.labels});
  for(const [locale,rows] of Object.entries(families.translations??{}))
    locales.set(locale,{...locales.get(locale),...rows});
  files['modlattice/items-v1.json']=json({modId:ns,blocks,entities,particles,trades,poses:families.poses,scripts:families.scripts,
    items:items.map(({name,stack,food,tab,actions})=>({name,stack,food,tab,actions}))});
  for(const {name,png,labels} of items) {
    const model=ns+':item/'+name;
    files[assets+'items/'+name+'.json']=json({model:{type:'minecraft:model',model}});
    files[assets+'models/item/'+name+'.json']=json({parent:'minecraft:item/generated',textures:{layer0:model}});
    files[assets+'textures/item/'+name+'.png']=png;
    for(const [locale,value] of Object.entries(labels)) {
      const rows=locales.get(locale)??{};
      rows['item.'+ns+'.'+name]=value;
      locales.set(locale,rows);
    }
  }
  for(const [locale,rows] of locales)files[assets+'lang/'+locale+'.json']=json(rows);
  for(const recipe of recipes)files['data/'+ns+'/recipe/'+recipe.name+'.json']=json({
    ...recipe.pattern?{type:'minecraft:crafting_shaped',pattern:recipe.pattern,key:recipe.key}:
      {type:'minecraft:crafting_shapeless',ingredients:recipe.ingredients},
    result:{id:recipe.result,count:recipe.count}
  });
  return archive(files);
}

// One in-memory unit per target. No untrusted disk cache can supply executable
// classes. Include the source adapter's lexical slots and translations as well.
export function javaItems() {
  const builder=createBuilder({host:nodeHost});
  return async (snapshot:ProjectSnapshot,loader:Loader,read:()=>PortableContent,fresh=false)=>{
    const profile=itemProfile(loader),saved=snapshot.profiles.get(profile.id);
    if(saved&&!compatible(saved,loader))throw failure('studio.sharedInvalid',{id:profile.id,field:'profile'});
    // Bedrock-only projects may have no Java profiles. Supply the default
    // for this build and its cache key without editing the project.
    const source=saved?snapshot:{
      ...snapshot,
      profiles:new Map(snapshot.profiles).set(profile.id,profile),
      hashes:new Map(snapshot.hashes).set('profiles/'+profile.id+'.json',digest(json(profile)))
    };
    const inputs=[...snapshot.hashes.keys()].filter(key=>!key.startsWith('profiles/')&&
      (!key.startsWith('extensions/')||key.startsWith('extensions/bedrock/')||
       key.startsWith('extensions/java/')||key.startsWith('extensions/java-'+loader+'/'))).sort();
    const name=snapshot.manifest.namespace+'-'+loader+'-'+gameVersion+'.jar';
    const result=await builder.build(source,profile.id,{
      id:'java',version:bridge(loader).version,
      plan:()=>[{key:'items',inputs,build:()=>[{path:name,bytes:assemble(loader,read())}]}]
    },{fresh});
    return {name,bytes:result.files.get(name)!,stats:result.stats};
  };
}
