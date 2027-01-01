import {documentJson,type Entry} from '../../bedrock';
import {zh} from '../../../../i18n/agent';
import type {Layer} from '../../../../design2d/scene';
import {readUILibrary,readUITextures,textureKeys,uiPack} from '../../native/uiData';
import {buildUI,type UILayer} from '../../native/uiScene';
import {parseSample,scenePresets,type ScenePreset} from '../../native/uiPreviewData';
import {bytes,check,digest,noSecrets,type Dict} from '../../../../agent/node/data';
import type {Tool} from '../../../../agent/core/protocol';
import {choice,int,shape,str} from '../../../../agent/core/schema';
import {inlinePreview,previewReceipt,imageHash} from '../../../../agent/providers/image';
import {view,type Session} from './batch';

// Only drawing instructions go to the renderer. Never capture the workbench,
// resolve an arbitrary URL or include PNG bytes in the turn's text result.
function drawing(n:UILayer):Layer{
  const {name,kind,depth,order,x,y,width,height,visible,opacity,clip,fill,
    text,color,fontSize,pixelFont,align,artwork,placeholder,parts,shadow,cumulativeOrder,propagateOpacity}=n;
  if(text)noSecrets(text);
  // Full pointers are already paginated in the tool output. Repeating each
  // generated cell's ancestry in the bitmap request can exceed the IPC budget.
  return {id:'',parent:'',name,kind,depth,order,x,y,width,height,visible,opacity,clip,fill,
    text,color,fontSize,pixelFont,align,artwork,placeholder,parts,shadow,cumulativeOrder,propagateOpacity,
    children:n.children.filter(c=>c.visible).map(drawing)};
}
export function uiPreviewTool(s:Session):Tool{
  return {
    name:'ui_preview',version:'1',access:'read',tags:['ui',...zh['agent.focusUI'].split(' '),'layout','preview'],
    description:'Render one indexed Bedrock JSON UI draft as visual input for the next request. Returns control pointers and logical bounds. Use its hash with document_preview or document_edit uiEdit. Bindings and engine renderers are approximate.',
    input:shape({path:str(256,'Indexed RP/ui/*.json control document.'),root:str(2048,'Top-level pointer or name, default screen.'),
      preset:choice(...scenePresets),sampleJson:str(16384,'Optional JSON overrides with values, collections and factories. Preview only.'),
      width:int(64,1920),height:int(48,1080),offset:int(0,6000)},['path']),
    async run(args,ctx){
      const {catalog,files}=await view(s,ctx);
      const {path}=args;
      check(s.renderUI&&s.images&&typeof path==='string','bad_args');
      const entry=catalog.objects.find(e=>e.path===path);
      check(entry&&(entry.subpack?.kind??entry.kind)==='uiScreen','wrong_resource');
      const index=uiPack(catalog,entry.subpack?.folder);
      const width=Number(args.width??320),height=Number(args.height??180);
      check(Number.isInteger(width)&&width>=64&&width<=1920&&Number.isInteger(height)&&height>=48&&height<=1080,'bad_args');
      const {text,revision,dirty}=await files.source(path,ctx);
      const document=documentJson(path,text);
      const read=async (e:Entry)=>e.kind==='texture'?(await files.imageRaw(e.path,index)).image:(await files.source(e.path,ctx)).text;
      const {library,partial,files:registered}=await readUILibrary(index,path,document,read);
      const sample=parseSample(String(args.sampleJson??''));
      check(sample,'bad_args');
      const scene=buildUI(document,width,height,library,{focus:String(args.root??''),preset:args.preset as ScenePreset,sample});
      const root=scene.primary;
      if(args.root)check(root&&(root.id===args.root||root.name===args.root),'not_found');
      check(root,'not_found');
      const keys=textureKeys([root]),textures=await readUITextures(index,keys,read);
      const layers=[drawing(root)];
      check(bytes(JSON.stringify(layers))<=2*1024*1024,'too_large');
      const nodes:Dict[]=[],offset=Number(args.offset??0);
      let total=0,count=0;
      function visit(n:UILayer){
        if(total++>=offset&&nodes.length<32&&count<7500){
          const item:Dict={id:n.id,kind:n.kind,x:n.x,y:n.y,width:n.width,height:n.height,
            visible:n.visible,readOnly:!!n.readOnly,fixed:!!n.fixed};
          if(n.template)item.template=n.template.slice(0,255);
          if(n.boundFields.length)item.boundFields=n.boundFields;
          if(Array.isArray(n.declared.bindings))item.bindingCount=n.declared.bindings.length;
          if(n.declared.bindings===undefined&&n.inherited?.bindings!==undefined)item.inheritedBindings=true;
          count+=bytes(JSON.stringify(item));nodes.push(item);
        }
        n.children.forEach(visit);
      }
      visit(root);
      ctx.assertCurrent();
      const image=await s.renderUI({width,height,layers,textures});
      const current=await files.source(path,ctx);
      ctx.assertCurrent();
      check(current.revision===revision&&current.text===text,'conflict');
      const preview=previewReceipt(s.visual,inlinePreview(image),imageHash(image),s.images);
      return {path,revision,dirty,hash:digest(text),root:root.id,...preview,width,height,preset:scene.mode,stats:scene.stats,
        registered:registered.includes(entry.subpack?.relative??entry.path.slice(index.roots.rp?.length??0)),
        roots:scene.roots.slice(0,24).map(r=>r.id.slice(0,160)),approximate:partial||!!scene.warnings.size||keys.length!==textures.length,
        missing:keys.filter(k=>!textures.some(t=>t.key===k)).slice(0,12).map(k=>k.slice(0,160)),
        warnings:[...scene.warnings].slice(0,12).map(k=>k.slice(0,160)),nodes,total,
        nextOffset:offset+nodes.length<total?offset+nodes.length:null};
    }
  };
}
