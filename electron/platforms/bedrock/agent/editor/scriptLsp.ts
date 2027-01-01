import {TextDocument} from 'vscode-languageserver-textdocument';
import {strictJson} from '../../bedrock';
import {release} from '../../compatibility/target';
import {zh} from '../../../../i18n/agent';
import type {Scripts} from '../../language/scripts';
import type {Selection} from '../../language/versions';
import {check,clean,object,digest,bytes,type Dict} from '../../../../agent/node/data';
import type {ReadTool} from '../../../../agent/core/protocol';
import {choice,int,shape,str} from '../../../../agent/core/schema';
import {view,type Session,type View} from './batch';
import {checkedText} from '../../../../agent/local/text';
import type {loadScripts} from './scripts';

export function scriptScopes(v:View){
  const bp=v.catalog.roots.bp;
  const scopes=new Map<string,string>();
  if(bp!==undefined)for(const r of v.catalog.platforms??[]){
    if(r.kind==='script'&&r.path.startsWith(bp))scopes.set('/pack/'+r.path.slice(bp.length),r.scope);
  }
  return scopes;
}
export async function withProgram<T>(selection:Selection,sources:Map<string,string>,
  visit:(program:Scripts,docs:Map<string,TextDocument>)=>T,scopes?:ReadonlyMap<string,string>):Promise<T> {
  const {Scripts}=await import('../../language/scripts');
  const docs=new Map([...sources].map(([name,text])=>['/pack/'+name,TextDocument.create('/pack/'+name,
    name.endsWith('.ts')?'typescript':'javascript',1,text.replace(/^\uFEFF/,''))] as const));
  const program=new Scripts('/pack',selection,docs,scopes);
  try {return visit(program,docs);} finally {program.dispose();}
}

export function scriptIssues(program:Scripts,file:string,doc:TextDocument) {
  const result=program.diagnostics(file).map(d=>({
    path:file.slice(6),line:d.range.start.line+1,column:d.range.start.character+1,code:d.code ?? 'script',
    level:d.severity===1 || d.code==='runtime-extension'?'error':'warning',message:clean(d.message).slice(0,300)
  }));
  // Do not report a clean SDK check when the draft suppresses the compiler.
  const guard=/^\s*(?:\/\/[ \t]*|\/\*+[ \t]*|\*[ \t]*)@ts-(?:nocheck|ignore|expect-error)\b|^\s*declare\s+module\s+['"]@minecraft\//gim;
  for (const m of doc.getText().matchAll(guard)) {
    const pos=doc.positionAt(m.index!+m[0].search(/\S/));
    result.unshift({path:file.slice(6),line:pos.line+1,column:pos.character+1,level:'error',code:'sdk-check-disabled',
      message:'Remove the type suppression or module override and use the installed SDK declaration.'});
  }
  return result;
}
function docs(value:unknown,limit=380) {
  const text=typeof value==='string'?value:object(value)&&typeof value.value==='string'?value.value:'';
  return clean(text).replace(/\*\*(@[\w]+)\*\*/g,'$1').replace(/\/__(?:bedrock|es)__\/\S+/g,'[SDK]').slice(0,limit);
}

export function scriptLsp(s:Session,load:typeof loadScripts):ReadTool {
  return {name:'script_lsp',access:'read',version:'2',tags:zh['agent.scriptTags'].split(' '),
    description:'TS/JS service. Use symbols with optional path & query to list declarations. definition/references/rename_preview require indexed path, 1-based line and UTF-16 column. Preview only. For completion/hover/signature use path or scratch source with /*cursor*/. Default diagnostics.',
    input:shape({action:choice('complete','hover','signature','diagnostics','definition','references','symbols','rename_preview'),includeDeclaration:{type:'boolean'},newName:str(100),offset:int(0,1000000),snapshot:str(24),path:str(256),source:str(524288),
      language:choice('js','ts'),line:int(1,1000000),column:int(1,1000000),query:str(72,'Filter completions by member name.')},[]),
    async run(args,ctx):Promise<Dict> {
      const current=await view(s,ctx);
      const {bp,manifest,sources}=await load(current);
      const action=String(args.action ?? 'diagnostics');
      const marker='/*cursor*/';
      const navigation=['definition','references','symbols','rename_preview'].includes(action);
      if (navigation) {
        check(args.source===undefined && (action==='symbols' || args.path && args.line && args.column),'bad_args');
        check((action==='rename_preview')===(typeof args.newName==='string'),'bad_args');
      } else check(args.source!==undefined||args.path!==undefined,'bad_args');
      check((args.line===undefined)===(args.column===undefined) && (!args.query||action==='complete'||action==='symbols'),'bad_args');
      if (action==='symbols'&&!args.path&&!sources.size) return {action,count:0,items:[],next:null};
      let name:string;
      if (args.path!==undefined) {
        check(typeof args.path==='string' && args.path.startsWith(bp) && sources.has(args.path.slice(bp.length)) &&
          args.language===undefined,'not_found');
        name=args.path.slice(bp.length);
      } else if (action==='symbols') name=sources.keys().next().value!;
      else {
        name='scripts/__agent_probe__.'+(args.language ?? 'ts');
        check(!sources.has(name),'conflict');
      }
      const source=checkedText(String(args.source ?? sources.get(name)));
      const at=args.source!==undefined ? source.indexOf(marker) : -1;
      check(at<0 || (at===source.lastIndexOf(marker) && !args.line),'bad_args');
      const text=at<0?source:source.slice(0,at)+source.slice(at+marker.length);
      sources.set(name,text);
      const {dependencies:deps=[]}=strictJson(manifest);
      check(Array.isArray(deps),'invalid_resource');
      const profile=release(s.port.target);
      check(profile,'unsupported');
      const proposed:string[]=[];
      for (const [module_name,version] of [['@minecraft/server',profile.server],['@minecraft/server-ui',profile.ui]]) {
        if ((module_name==='@minecraft/server'||/['"]@minecraft\/server-ui['"]/.test(text)) &&
            !deps.some(d=>d?.module_name===module_name)) {
          deps.push({module_name,version});
          proposed.push(module_name);
        }
      }
      const {dependencies,readType}=await import('../../language/versions');
      const selection=dependencies(JSON.stringify({dependencies:deps}),{target:s.port.target,platform:s.port.profile.platform,
        experiments:s.port.profile.experiments});
      const modules=[...selection.selected.values()].map(m=>({name:m.name,version:m.version,proposed:proposed.includes(m.name)}));
      const sdk=digest(JSON.stringify([...selection.selected.values()].map(m=>[m.name,m.version,digest(readType(m))]).sort()));
      const scriptRevision=digest(JSON.stringify([s.port.target,s.port.profile.platform,s.port.profile.experiments,
        manifest,[...sources].sort(([a],[b])=>a.localeCompare(b)).map(([p,text])=>[p,digest(text)]),deps,sdk]));
      const base={action,target:s.port.target,path:args.path??null,modules,sdk,scriptRevision,
        surface:args.source!==undefined?'candidate':'file'};
      const errors=selection.issues.filter(i=>!i.warning);
      if (errors.length || deps.some(d=>d?.module_name && !selection.selected.has(d.module_name))) {
        return {...base,verified:false,issue:docs(errors[0]?.message ?? 'No matching offline declaration. Check script_check.')};
      }
      return withProgram<Dict>(selection,sources,(program,files)=>{
        ctx.assertCurrent();
        const file='/pack/'+name,doc=files.get(file)!;
        const pos=args.line?{line:Number(args.line)-1,character:Number(args.column)-1}:doc.positionAt(at>=0?at:text.length);
        const normalized=doc.positionAt(doc.offsetAt(pos));
        check(normalized.line===pos.line && normalized.character===pos.character,'bad_args');
        const point={line:pos.line+1,column:pos.character+1};
        if (navigation) {
          const snapshot=digest(JSON.stringify([manifest,[...sources]])).slice(0,24);
          check(!args.snapshot || args.snapshot===snapshot,'conflict');
          const offset=Number(args.offset??0),items:Dict[]=[];
          let count=0,hidden=0,full=false;
          function add(path:string,span:{start:{line:number;character:number};end:{line:number;character:number}},more:Dict={}) {
            if (!path.startsWith('/pack/')||!sources.has(path.slice(6))) {hidden++;return;}
            if (count++<offset || full) return;
            const row={path:bp+path.slice(6),line:span.start.line+1,column:span.start.character+1,
              endLine:span.end.line+1,endColumn:span.end.character+1,...more};
            if (items.length>=24||bytes(JSON.stringify([...items,row]))>4400) {full=true;return;}
            items.push(row);
          }
          if (action==='symbols') {
            for(const path of (args.path?[file]:files.keys())) {
              if (!path.startsWith('/pack/')) continue;
              for(const symbol of program.symbols(path,String(args.query??'').toLowerCase()))
                add(path,symbol.range,{name:docs(symbol.name,160),kind:symbol.kind});
            }
          } else if (action==='rename_preview') {
            for (const edit of program.rename(file,pos,String(args.newName)))
              for (const e of edit.edits) add(edit.path,e.range,{replacement:docs(e.newText,200)});
          } else {
            for(const target of program.locations(file,pos,action==='references',args.includeDeclaration!==false))
              add(target.path,target.range);
          }
          check(offset<=count,'bad_args');
          return {...base,snapshot,count,items,next:full?offset+items.length:null,incomplete:hidden>0,
            ...(hidden?{hint:'Only project locations are visible. Use script_api for SDK declarations.'}:{})};
        }
        if (action==='complete') {
          const query=String(args.query??'').toLowerCase();
          const matches=program.complete(file,pos).filter(i=>i.label.toLowerCase().includes(query))
            .sort((a,b)=>Number(b.label.toLowerCase().startsWith(query))-Number(a.label.toLowerCase().startsWith(query)));
          const items=matches.slice(0,12).map((it,i)=>{
            const detail=i<3?program.resolve(file,it):it;
            return {label:docs(it.label,120),signature:docs(detail.detail,200),...(i<3?{description:docs(detail.documentation,180)}:{})};
          });
          return {...base,...point,count:matches.length,items};
        }
        if (action==='hover') {
          const info=program.hover(file,pos);
          return {...base,...point,found:!!info,hover:docs(info?.contents,1200)};
        }
        if (action==='signature') {
          const help=program.signature(file,pos);
          return {...base,...point,found:!!help,parameter:help?Number(help.activeParameter??0)+1:null,
            signatures:help?.signatures.slice(0,4).map(sig=>({label:docs(sig.label,440),description:docs(sig.documentation)}))??[]};
        }
        const issues=scriptIssues(program,file,doc);
        const errors=issues.filter(i=>i.level==='error').length;
        return {...base,scope:'file',verified:errors===0,diagnostics:{errors,warnings:issues.length-errors,issues:issues.slice(0,8)}};
      },scriptScopes(current));
    }
  };
}
