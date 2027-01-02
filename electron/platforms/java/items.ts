import {scriptMediaIds} from './scriptIds';
import { zipSync } from 'fflate';
import { compatible, gameVersion, itemProfile, runtimeVersion, javaTarget, isJavaVersion, type JavaVersion,
  type PortableContent, type Loader } from '../../application/itemTargets';
import { createBuilder, type ProjectSnapshot } from '../../kernel';
import { digest, nodeHost } from '../../hosts/node';
import { failure } from '../../i18n';
import {brotliDecompressSync} from 'node:zlib';
import classes from './classes.json';
import variants from './variants.json';
import {legacyClasses,privateRuntime} from './legacy';
import {lowerResources} from './portable';

type Entries=Record<string,Uint8Array>;
const runtimeId='modlattice_items';
const json=(value:unknown)=>Buffer.from(JSON.stringify(value));
const archive=(entries:Entries)=>zipSync(entries,{mtime:new Date(2000,0,1),level:6});
const entry='org.modlattice.items.FabricItems';

function metadata(loader:Loader,id:string,runtime:boolean,mc:JavaVersion):Entries {
  const pin=javaTarget(mc);
  if(mc==='1.12.2')return {
    'mcmod.info':json([{modid:id,name:id,version:runtimeVersion,mcversion:mc,description:id}]),
    'pack.mcmeta':json({pack:{pack_format:pin.pack,description:id}})
  };
  if(loader==='fabric')return {'fabric.mod.json':json({
    schemaVersion:1,id,version:runtimeVersion,name:id,
    depends:{minecraft:mc,java:'>='+pin.java,fabricloader:'>='+pin.loaders.fabric,
      [pin.pack<8?'fabric':'fabric-api']:'>='+pin.api,...runtime?{}:{[runtimeId]:runtimeVersion}},
    ...runtime?{mixins:['modlattice.player.json'],entrypoints:{main:[entry],client:[entry+'$Client']}}:{jars:[{file:'META-INF/jars/'+runtimeId+'.jar'}]}
  })};
  const neo=loader==='neoforge'&&mc!=='1.20.1';
  const dependencies:Record<string,string>={minecraft:mc,[neo?'neoforge':'forge']:pin.loaders[loader]!};
  const single=pin.pack<8;
  if(!runtime&&!single)dependencies[runtimeId]=runtimeVersion;
  const toml=[
    'modLoader="'+(runtime||single?'javafml':'lowcodefml')+'"',
    'loaderVersion="[1,)"','license="All Rights Reserved"','[[mods]]',
    'modId="'+id+'"','version="'+runtimeVersion+'"','displayName="'+id+'"',
    ...(neo&&runtime?['[[mixins]]','config="modlattice.player.json"']:[]),
    ...Object.entries(dependencies).flatMap(([mod,version])=>[
      '[[dependencies.'+id+']]','modId="'+mod+'"',neo?'type="required"':'mandatory=true',
      'versionRange="['+version+']"','ordering="NONE"','side="BOTH"'
    ])
  ];
  return {['META-INF/'+(neo?'neoforge.':'')+'mods.toml']:Buffer.from(toml.join('\n')+'\n'),
    'pack.mcmeta':json({pack:{pack_format:pin.pack,description:id}})};
}

// Trusted editor payload only. Decode on the first Java build, then keep
// the runtime JAR and its build key independent of project content.
type Classes=Record<Loader,Record<string,string>>;
export const decodeRuntime=():Classes=>JSON.parse(brotliDecompressSync(Buffer.from(classes.packed,'base64')).toString());
let bytecode:Classes|undefined;
let variantsByTarget:Record<string,Record<string,string>>|undefined;
function payload(loader:Loader,mc:JavaVersion){
  if(mc===gameVersion)return (bytecode??=decodeRuntime())[loader];
  variantsByTarget??=JSON.parse(brotliDecompressSync(Buffer.from(variants.packed,'base64')).toString());
  const data=variantsByTarget?.[loader+'-'+mc];
  if(!data)throw failure('native.outputChanged');
  return data;
}
const runtimes=new Map<string,{files:Entries;version:string}>();
function addScriptRuntime(loader:Loader,code:Entries,mc:JavaVersion,ns?:string){
  const java=javaTarget(mc).java;
  const useMixins=loader!=='forge'||mc!=='1.14.4';
  const mixins=ns?ns+'.player.json':'modlattice.player.json';
  if(useMixins)code[mixins]=json({required:true,minVersion:'0.8',compatibilityLevel:'JAVA_'+java,
    package:'org.modlattice.items.'+(ns?'p_'+ns+'.':'')+'mixin',
    mixins:['ExplosionMixin','ProjectileMixin',...java===8?['SourceMixin']:[],
      ...javaTarget(mc).pack<=5?['ThrownMixin']:[],
      ...mc==='1.14.4'?['FireballMixin']:[],
      ...loader==='fabric'?['FabricPlacementMixin',...java<=17?['DamageMixin']:[]]:[],
      ...java===8&&(loader==='fabric'||mc==='1.15.2')?['UnloadMixin']:[]],
    client:['PlayerPoseMixin']});
  if(useMixins&&(loader==='forge'||loader==='neoforge'&&mc==='1.20.1'))code['META-INF/MANIFEST.MF']=Buffer.from('Manifest-Version: 1.0\r\nMixinConfigs: '+mixins+'\r\n\r\n');
  for(const [name,data] of Object.entries(payload(loader,mc))){
    const bytes=Buffer.from(data,'base64');
    if(!/^org\/modlattice\/items\/(?:mixin\/)?[\w$]+\.class$/.test(name)||bytes.length<8||bytes.readUInt32BE(0)!==0xcafebabe||bytes.readUInt16BE(6)!==java+44)
      throw failure('native.outputChanged');
    code[name]=bytes;
  }
  for(const cls of ['Effect','Visuals','PlayerPoses',...useMixins?['mixin/PlayerPoseMixin','mixin/ExplosionMixin','mixin/ProjectileMixin']:[],'ScriptCommands','ScriptHooks','ScriptVM']){
    if(!code['org/modlattice/items/'+cls+'.class'])throw failure('native.outputChanged');
  }
}
function bridge(loader:Loader,mc:JavaVersion){
  const key=mc+'/'+loader;
  const cached=runtimes.get(key);
  if(cached)return cached;
  if(loader==='forge'&&javaTarget(mc).pack<8){
    const runtime={files:{},version:'standalone.1/'+digest(json(payload(loader,mc)))};
    runtimes.set(key,runtime);
    return runtime;
  }
  const code=metadata(loader,runtimeId,true,mc);
  if(javaTarget(mc).scripts)addScriptRuntime(loader,code,mc);
  const path='META-INF/'+(loader==='fabric'?'jars':'jarjar')+'/'+runtimeId+'.jar';
  const files:Entries={[path]:archive(code)};
  if(loader!=='fabric')files['META-INF/jarjar/metadata.json']=json({jars:[{
    identifier:{group:'org.modlattice',artifact:runtimeId},
    version:{range:'['+runtimeVersion+']',artifactVersion:runtimeVersion},path,isObfuscated:false
  }]});
  const runtime={files,version:'content.10/'+digest(files[path])};
  runtimes.set(key,runtime);
  return runtime;
}

function assemble(loader:Loader,content:PortableContent,mc:JavaVersion) {
  const {namespace:ns,items,recipes,families}=content;
  if(mc==='1.14.4'&&loader==='forge'&&families.poses)
    throw failure('studio.javaUnavailable',{version:'Forge '+mc,id:ns,feature:'Player poses'});
  const files:Entries={...metadata(loader,ns,false,mc),...bridge(loader,mc).files,...families.files};
  const assets='assets/'+ns+'/';
  const locales=new Map<string,Record<string,string>>();
  const {blocks,entities,particles,trades}=families;
  if(Object.keys(families.labels).length)locales.set('en_us',{...families.labels});
  for(const [locale,rows] of Object.entries(families.translations??{}))
    locales.set(locale,{...locales.get(locale),...rows});
  files['modlattice/items-v1.json']=json({modId:ns,blocks,entities,particles,trades,poses:families.poses,scripts:families.scripts,
    ...(families.scripts?.length?{scriptIds:scriptMediaIds(mc)}:{}),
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
  if(mc!==gameVersion)lowerResources(mc,content,files);
  if(loader==='forge'&&javaTarget(mc).pack<8){
    if(!javaTarget(mc).classic){
      addScriptRuntime(loader,files,mc,ns);
      privateRuntime(files,ns,javaTarget(mc).java);
      for(const name of Object.keys(files))if(name.startsWith('data/'+ns+'/dimension/')){
        files[name]=Buffer.from(Buffer.from(files[name]).toString().replaceAll('"modlattice_items:terrain"','"'+ns+':terrain"'));
      }
    }else Object.assign(files,legacyClasses(payload(loader,mc),ns,javaTarget(mc).java,entities.length));
    files['modlattice/'+ns+'.json']=files['modlattice/items-v1.json'];
    delete files['modlattice/items-v1.json'];
  }
  return archive(files);
}

// One in-memory unit per target. No untrusted disk cache can supply executable
// classes. Include the source adapter's lexical slots and translations as well.
export function javaItems() {
  const builder=createBuilder({host:nodeHost});
  return async (snapshot:ProjectSnapshot,loader:Loader,read:()=>PortableContent,fresh=false,mc:JavaVersion=gameVersion)=>{
    if(!isJavaVersion(mc)||!javaTarget(mc).loaders[loader])throw failure('errors.targetUnsupported');
    const profile=itemProfile(loader),saved=snapshot.profiles.get(profile.id);
    if(saved&&!compatible(saved,loader))throw failure('studio.sharedInvalid',{id:profile.id,field:'profile'});
    // Bedrock-only projects may have no Java profiles. Supply the default
    // for this build and its cache key without editing the project.
    if(mc!==gameVersion){
      const pin=javaTarget(mc);
      profile.version=mc;
      profile.loader={id:loader,version:pin.loaders[loader]!};
      profile.options={...profile.options,fabricApi:pin.api};
    }
    const source=saved&&mc===gameVersion?snapshot:{
      ...snapshot,
      profiles:new Map(snapshot.profiles).set(profile.id,profile),
      hashes:new Map(snapshot.hashes).set('profiles/'+profile.id+'.json',digest(json(profile)))
    };
    const inputs=[...snapshot.hashes.keys()].filter(key=>!key.startsWith('profiles/')&&
      (!key.startsWith('extensions/')||key.startsWith('extensions/bedrock/')||
       key.startsWith('extensions/java/')||key.startsWith('extensions/java-'+loader+'/'))).sort();
    const name=snapshot.manifest.namespace+'-'+loader+'-'+mc+'.jar';
    const result=await builder.build(source,profile.id,{
      id:'java',version:bridge(loader,mc).version,
      plan:()=>[{key:'items',inputs,build:()=>[{path:name,bytes:assemble(loader,read(),mc)}]}]
    },{fresh});
    return {name,bytes:result.files.get(name)!,stats:result.stats};
  };
}
