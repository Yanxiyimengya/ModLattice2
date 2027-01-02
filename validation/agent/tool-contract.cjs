const assert=require('node:assert/strict'),{test}=require('node:test'),{createHash}=require('node:crypto'),path=require('node:path');
const build=process.env.ML_KERNEL_OUT||path.resolve(__dirname,'../../dist-electron');
const ea=x=>require(path.join(build,'agent',x)),be=x=>require(path.join(build,'platforms/bedrock/agent',x));
require(path.join(build,'workspace'));be('../project');be('../application');
const {Catalog,validatePlan,resolveInput,planSpec,decodePlan}=ea('core/catalog');
const {args,argumentIssue,shape,str,int,choice}=ea('core/schema');
const {bedrockDomain}=be('domain');
const digest=x=>createHash('sha256').update(x).digest('hex');
const target='1.26.70',proj={platform:'bedrock',version:target,namespace:'lab',experiments:{}};
const creation=new (be('editor/platform').CreationPolicy)('common','',true,true);
const port={target,profile:proj,creation,projectItems:true,active:'BP/items/lab.json'},roots={bp:'BP/',rp:'RP/'};
const session={id:'fixture',project:proj},catalog={roots,objects:[],entries:[]},s={port,files:{},work:{},service:{},session,roots,uploads:[{name:'fixture.mcaddon',kind:'package',nativeData:''}],images:[],renderUI(){}};
const host={renderParticles:async()=>assert.fail('schema probe should not render'),webTools:()=>[ea('web/search').searchTool({},'https://example.invalid'),ea('web/fetch').webTool({})]};
const ref={folder:'fixture',root:path.resolve(__dirname,'contract-material-fixture'),identity:'test-identity',grant:'test-grant'};
const rows=[];
function add(tools){rows.push(...tools)}
add(be('editor/workspace').ProjectPort.prototype.observations.call(port));
add(be('editor/files').ProjectFiles.prototype.tools.call({project:session},[],catalog,[]));
for(const mode of ['steps','command'])add(be('editor/tools').editorTools(port,mode));
for(const roots of [{bp:'BP/',rp:'RP/'},{bp:'BP/'},{rp:'RP/'},{world:true},{ }])add(be('editor/native').nativeTools({...s,roots},host,'zh'));
add(be('editor/items').itemTools(port,{},session,{}));
add([be('editor/externalAssets').externalAssets(ref,[]),be('editor/textureImport').textureImport(port,{},[],[],ref),ea('local/external').externalTool(()=>true,ref)]);
add(ea('activity').RunWork.prototype.tools.call({},{}));
add([be('editor/undoCreation').undoCreation('one','t',session,new Map([['one',{created:true,proof:{file:'fake',thread:'t'},resource:'fixture'}]]),{},port,()=>[]).tool]);
add(be('peer').bedrockPeer.pins.map(p=>({...p,version:'fixture',access:'mcp'})));
const req={grant:'a'.repeat(64),project:path.resolve(__dirname,'project-fixture'),candidate:ref.root};
add([ea('local/assets').requestMaterialAccess(req),ea('local/assets').requestMaterialAccess({...req,candidate:undefined})]);
add([be('editor/externalAssets').externalAssets(undefined,[],req),be('editor/textureImport').textureImport(port,{},[],[],undefined,req)]);
const registryTools=[...new Map(rows.slice().reverse().map(t=>[t.name,t])).values()];
const registry=new Catalog({digest},registryTools,bedrockDomain);
const all=[...registryTools,registry.get('find_tools'),{...planSpec(registryTools),access:'plan'}].sort((a,b)=>a.name.localeCompare(b.name));
const baseline='agent_status attachment_read compatibility_check content_create content_preview diagnostic_summary document_edit document_inspect document_preview document_save external_assets external_assets_authorize external_audit external_item find_tools index_search inspector item_create item_create_preview item_edit item_preview item_read item_save item_undo_create make_plan model_inspect molang_api molang_check package_import package_inspect project_diff project_files project_image project_overview project_read project_search project_validate resource_delete resource_delete_preview resource_list resource_move resource_move_preview resource_references run_command script_api script_check script_configure script_create script_lsp script_preview spawn_agent stack_apply stack_change stack_preview stack_verify subpack_copy subpack_copy_preview task_list terminal_status texture_import texture_preview texture_register translation_edit translation_preview ui_preview update_plan web_fetch web_search workspace_status'.split(' ');
const byVariant=new WeakMap();
const norm=(t,input)=>{
 if(t.name==='make_plan')return ea('core/schema').normalizeArgs(t.input,input);
 if(t.name==='find_tools')return registry.normalize(t.name,input);
 let c=byVariant.get(t);
 if(!c){c=new Catalog({digest},[t],bedrockDomain);byVariant.set(t,c)}
 return c.normalize(t.name,input);
};
function seed(s,full=false){
 switch(s.type){
 case'object':return Object.fromEntries(Object.entries(s.properties).filter(([k])=>full||s.required.includes(k)).map(([k,v])=>[k,seed(v,full)]));
 case'array':return Array.from({length:Math.max(s.minItems,full?1:0)},()=>seed(s.items,full));
 case'string':return s.enum?.[0]??'a'.repeat(Math.max(1,s.minLength??0));
 case'integer':case'number':return s.minimum;
 case'boolean':return false;
 default:throw Error(s.type)
 }
}
test('Contract: inventory of every exposed host tool plus planning, deferred and direct variants',()=>{
 const names=all.map(t=>t.name).sort();
 assert.equal(all.find(t=>t.name==='project_export')?.access,'export');
 assert.equal(all.find(t=>t.name==='runtime_inspect')?.access,'read');
 for(const name of ['particle_preview','particle_compare','particle_tune'])assert.equal(all.find(t=>t.name===name)?.access,'read');
 for(const n of baseline)assert(names.includes(n),'missing '+n);
 assert.equal(new Set(names).size,names.length);
 console.log('Tool inventory:', names.length,names.join(', '));
 const direct=be('tasks').task;
 const commands='check compatibility-check content-create content-preview dependencies diff document document-edit document-preview document-save external-audit files find grep inspect item-create item-edit item-preview item-save list molang-api molang-check package-import package-inspect peer preview project project-validate read read-file references resource-delete resource-delete-preview resource-move resource-move-preview run-command script-api script-check script-configure script-create script-lsp script-preview search stack subpack-copy subpack-copy-preview texture-preview texture-register translation-edit translation-preview undo-create web-fetch web-search workspace'.split(' ');
 const suffix={stack:' 10',preview:' 10','undo-create':' 00000000-0000-4000-8000-000000000001','external-audit':' {"action":"list"}'};
 for(const command of commands){
   const result=direct('/'+command+(suffix[command]||''),'react',port.active,false,port.active,'full');
   for(const tool of result.tool?[result.tool]:(result.steps||[]).map(s=>s.tool))assert(names.includes(tool),command+' -> '+tool);
 }
 console.log('Resolved slash aliases:',commands.length);
});
test('Contract: every declared parameter position has schema probes, aliases and strict invalid values',async()=>{
 let checks=0,fields=0,aliases=0;
 const probe=(t,x,accepted,label)=>{checks++; const y=norm(t,x);assert.deepEqual(norm(t,y),y,t.name+': idempotent '+label);
  if(accepted)args(t.input,y);else{assert.throws(()=>args(t.input,y),t.name+': '+label);assert(argumentIssue(t.input,y),t.name+': missing hint '+label)}};
 // Test each distinct runtime schema for the same name (e.g. focused vs workspace,
 // single pack vs dual pack), not just a hand-maintained list of fields.
 const selected=await be('editor/tools').selectedEditorTools({...port,list:()=>[port.active]}, {actor:'editor',project:'fixture',session:'fixture'},'steps');
 const more=[...selected,...be('editor/items').itemTools({...port,projectItems:false}, {},session,{}),...be('editor/items').itemTools({...port,active:'',projectItems:true},{},session,{})];
 const variants=[...new Map([...rows,...more,registry.get('find_tools'),all.find(t=>t.name==='make_plan')].map(t=>[[t.name,JSON.stringify(t.input)].join(':'),t])).values()];
 for(const t of variants){
  const full=seed(t.input,true);
  probe(t,seed(t.input),true,'required fields');probe(t,full,true,'all field schemas');
  probe(t,{...full,unexpectedField:'no'},false,'unknown');
  // Normalization for a concrete variant's schema, not the canonical name's other mode.
  function walk(s,parents){
   if(s.type==='array'){if(s.maxItems===0)return;return walk(s.items,[...parents,0])}
   if(s.type!=='object')return;
   for(const [k,v] of Object.entries(s.properties)){
    fields++;
    const set=(value,drop=false)=>{const x=structuredClone(full);let o=x;
      for(const z of parents)o=o[z];if(drop)delete o[k];else o[k]=value;return x};
    const explicitJson=k==='valueJson'&&['item_create','item_create_preview','item_edit','item_preview','document_edit','document_preview'].includes(t.name);
    const alternateSource=t.name==='texture_import'&&k==='id'&&parents.length===0&&typeof full.path==='string';
    probe(t,set(null),explicitJson||alternateSource,parents.concat(k).join('.')+' null');
    probe(t,set(null,true),!s.required.includes(k),'presence '+k);
    if(t.access!=='mcp'&&['integer','number','boolean'].includes(v.type)){
      const val=seed(v);probe(t,set(String(val)),true,'numeric/boolean string '+k);aliases++;
      probe(t,set(v.type==='boolean'?'yes':'Infinity'),false,'ambiguous '+k);
    }
    if(t.access!=='mcp'&&v.type==='string'&&v.enum?.length&&v.enum[0].length<240&&/^[a-z0-9][a-z0-9_.-]*$/i.test(v.enum[0])){
      probe(t,set(' '+v.enum[0]+' '),true,'enum spacing '+k);aliases++;
      probe(t,set('__not_a_member__'),false,'unknown enum '+k);
    }
    if(t.access!=='mcp'&&v.type==='array'&&v.minItems<=1&&v.items.type==='object'){
      probe(t,set(seed(v.items,true)),true,'one structured entry '+k);aliases++;
    }
    walk(v,[...parents,k]);
   }
  }
  walk(t.input,[]);
 }
 console.log('Schema variants/field positions/probes/scalar aliases:',variants.length,fields,checks,aliases);
});
test('Contract: only unambiguous query/folder/source representations normalize; no widened target',()=>{
 const normalize=(n,x)=>registry.normalize(n,x);
 assert.deepEqual(normalize('project_files',{query:'',directory:'.',tree:'true',depth:' 3.0 '}),{tree:true,depth:3});
 assert.deepEqual(normalize('project_files',{directory:'./BP\\items/'}),{directory:'BP/items'});
 for(const directory of ['..','../other','BP/../RP','BP/.agent','C:\\other','\\\\device\\root'])assert.deepEqual(normalize('project_files',{directory}),{directory});
 assert.deepEqual(normalize('project_files',{query:' ' }),{query:' '});
 assert.deepEqual(normalize('find_tools',{list:true,query:'',queries:[]}),{list:true});
 assert.deepEqual(normalize('project_read',{paths:'BP/items/lab.json',path:'',query:''}),{paths:['BP/items/lab.json']});
 assert.deepEqual(normalize('project_search',{query:'',path:''}),{query:''});assert.throws(()=>args(registry.get('project_search').input,normalize('project_search',{query:''})),/bad_args/);
 assert.deepEqual(normalize('item_edit',{resource:'',name:'  red  ',changes:[]}),{resource:'',name:'  red  ',changes:[]});
 assert.deepEqual(normalize('item_edit',{resource:'BP\\items\\lab.json',changes:[{component:'minecraft:max_stack_size',valueJson:23}],save:'true'}),
   {resource:'BP/items/lab.json',changes:[{component:'minecraft:max_stack_size',valueJson:'23'}],save:true});
 assert.deepEqual(normalize('item_edit',{resource:'BP/items/lab.json',changes:{component:'minecraft:max_stack_size',valueJson:23}}),{resource:'BP/items/lab.json',changes:[{component:'minecraft:max_stack_size',valueJson:'23'}]});
 assert.deepEqual(normalize('item_edit',{resource:'BP\\..\\other.json',name:'a'}),{resource:'BP\\..\\other.json',name:'a'});
 const raw={path:'BP/items/lab.json',edits:[{pointer:'/a',valueJson:{a:'  literal  '}}]};
 assert.deepEqual(normalize('document_edit',raw),raw);
 assert.deepEqual(normalize('texture_import',{id:null,path:'a.png',stem:'x'}),{path:'a.png',stem:'x'});
 assert.deepEqual(normalize('external_item',{resource:' BP/items/lab.json '}),{resource:' BP/items/lab.json '});
 const draft={call:{name:'item_edit',input:{},id:'draft'},operation:'one',result:{ok:true,value:{resource:'BP/items/lab.json',changed:true,saved:false}}};
 assert.equal(bedrockDomain.routes([draft])[0],'item_save');
 assert(!bedrockDomain.routes([draft,{call:{name:'item_save',input:{},id:'save'},operation:'two',result:{ok:true,value:{resource:'BP/items/lab.json',saved:true}}}]).includes('item_save'));
 for(const t of all.filter(t=>t.name!=='make_plan'))assert(registry.inputHint(t.name,{}),t.name);
 const hostTool={name:'amount',version:'1',description:'fixture amount',access:'read',input:shape({value:int(0,20)}),run:()=>({})};
 const hostRegistry=new Catalog({digest},[hostTool],bedrockDomain);
 for(const value of ['1e-999','20.0000000000000001','1e99','1.00000000000000001','21','0x02','01','2.3','2\\n'])assert.throws(()=>args(hostTool.input,hostRegistry.normalize('amount',{value})));
 assert.deepEqual(hostRegistry.normalize('amount',{value:'2e0'}),{value:2});
});
test('Contract: generated plan, direct step and resolved reference use the same normalized call',()=>{
 const a={allows:()=>true};
 const spec=planSpec([registry.get('project_files'),registry.get('stack_preview')]);
 const draft={steps:[{title:'Browse',tool:'project_files',inputJson:{tree:'true',query:'',depth:'3',directory:'.'}},{title:'Read',tool:'stack_preview',inputJson:JSON.stringify({resource:{$ref:'0.path'},size:'3'})}]};
 const normalized=validatePlan(decodePlan(spec,draft),registry,a);
 assert.deepEqual(normalized[0].input,{tree:true,depth:3});
 assert.deepEqual(normalized[1].input,{resource:{$ref:'0.path'},size:3});
 const completed=[{result:{ok:true,value:{path:'BP/items/lab.json'}}}];
 const t=registry.get(normalized[1].tool);
 assert.deepEqual(resolveInput(t.input,normalized[1].input,completed,x=>registry.normalize(t.name,x)),{resource:'BP/items/lab.json',size:3});
});
