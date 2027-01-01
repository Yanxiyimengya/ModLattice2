import {computed,defineComponent,h,inject,provide,shallowReactive,watchEffect,type InjectionKey,type ObjectDirective,type PropType} from 'vue';
import {LButton} from 'lattice-ui';
import {findNodeAtLocation,findNodeAtOffset,getNodePath,parseTree} from 'jsonc-parser';
import {display,t,type Text} from '../../electron/i18n';
import type {LogEntry} from './consoleMessages';
import type {useDocuments} from './documents';
import type {NativeEditor} from './native/editor';
import {sourceAction} from './previewDiagnostics';
import {clientRoot,visualKinds,visualSlot} from '../../electron/platforms/bedrock/native/clientBiome';

type Notice={message:string; label?:string; field?:string; keys?:(string|number)[]; level?:'error'|'warning'; code?:string; alternate?:string};
type Feedback={live:Map<symbol,Notice[]>;show:()=>void};
const key:InjectionKey<Feedback>=Symbol('inspector-feedback');

// Draft errors have the lifetime of the control. They must disappear on correction,
// selection changes and unmount, without adding a log entry on each keystroke.
export const InspectorIssue=defineComponent({
  props:{message:String,warning:Boolean,reported:Boolean,keys:Array as PropType<(string|number)[]>,code:String,alternate:String},
  setup(props){
    const panel=inject(key,undefined),token=Symbol();
    watchEffect(cleanup=>{
      if(!panel||!props.message||props.reported)return;
      panel.live.set(token,[{message:props.message,keys:props.keys,code:props.code,alternate:props.alternate,
        level:props.warning?'warning':'error'}]);
      cleanup(()=>panel.live.delete(token));
    });
    return ()=>h(LButton,{class:'inspector-issue',icon:'alert',iconOnly:true,variant:'subtle',
      title:props.message||t('workbench.problems'),label:props.message||t('workbench.problems'),onClick:panel?.show});
  }
});

type FieldHint={keys:(string|number)[];error?:string};
type ResolveField=(group:string,field:string)=>FieldHint|undefined;
const fields=new WeakMap<HTMLElement,ResolveField>();
export function propertyFields(resolve:ResolveField):ObjectDirective<HTMLElement>{
  return {mounted(root){fields.set(root,resolve);},beforeUnmount(root){fields.delete(root);}};
}

export function propertyRejections(change:(token:symbol,rows:Notice[])=>void,
  nativeErrors:()=>ReadonlyMap<string,string>=()=>new Map()):ObjectDirective<HTMLElement>{
  const instances=new WeakMap<HTMLElement,()=>void>();
  // Lattice 0.7.1 keeps rejected proposals inside its inspector. Its row has
  // an accessible description but there is no validation event for a refusal.
  // Only bridge those built-in descriptions, never scan unrelated alerts or dialogs.
  return {
    mounted(root){
      const token=Symbol();
      let previous='';
      const marked=new Map<HTMLElement,{original:string|null;message:string}>();
      function restore(row:HTMLElement){
        const title=marked.get(row);
        if(!title)return;
        if(row.getAttribute('title')===title.message){
          if(title.original===null)row.removeAttribute('title');
          else row.setAttribute('title',title.original);
        }
        if(row.matches('.l-property-row'))delete row.dataset.fieldError;
        marked.delete(row);
      }
      function update(){
        const rows:Notice[]=[];
        const hints=new Map<HTMLElement,FieldHint>();
        const invalid=new Map<HTMLElement,string>();
        const native=nativeErrors();
        for(const row of root.querySelectorAll<HTMLElement>('.l-property-row[data-field]')){
          const field=row.dataset.field;
          if(!field||row.closest('dialog,[role=dialog]'))continue;
          const list=row.closest<HTMLElement>('.component-list');
          const group=row.closest<HTMLElement>('[data-group]')?.dataset.group;
          const hint=list&&group&&fields.get(list)?.(group,field);
          if(hint)hints.set(row,hint);
          const message=hint&&hint.error||row.closest('[data-native-properties]')&&native.get(field);
          if(message)invalid.set(row,message);
        }
        const errors=new Set(root.querySelectorAll<HTMLElement>('.l-property-error'));
        for(const control of root.querySelectorAll<HTMLElement>('[aria-invalid=true][aria-errormessage]')){
          const row=control.closest('.l-property-row');
          const error=control.ownerDocument.getElementById(control.getAttribute('aria-errormessage')??'');
          if(row&&error&&error.closest('.l-property-row')===row)errors.add(error);
        }
        for(const error of errors){
          const message=error.textContent?.trim();
          if(!message||error.closest('dialog,[role=dialog]'))continue;
          const row=error.closest<HTMLElement>('.l-property-row');
          const label=row?.querySelector('.l-property-label')?.textContent?.trim()||
            error.parentElement?.querySelector('[aria-label]')?.getAttribute('aria-label')||undefined;
          const field=row?.dataset.field;
          const notice:Notice={message,label,field,keys:row?hints.get(row)?.keys:undefined};
          if(row)invalid.set(row,message);
          if(field?.startsWith('[')&&error.closest('[data-native-properties]')){
            try{
              const keys=JSON.parse(field);
              if(Array.isArray(keys)&&keys.every(k=>typeof k==='string'||Number.isInteger(k)))notice.keys=keys;
            }catch{/* Other property editors can use arbitrary string ids. */}
          }
          rows.push(notice);
        }
        const titles=new Map(invalid);
        for(const [row,message] of invalid){
          if(!row.hasAttribute('data-field-error'))row.dataset.fieldError='';
          // A number input, label or custom control may own a nearer title.
          // Replace just this row's descendants and restore their exact text.
          for(const element of row.querySelectorAll<HTMLElement>('[title]')){
            if(element.closest('.l-property-row')===row&&!element.closest('dialog,[role=dialog]'))
              titles.set(element,message);
          }
        }
        for(const element of marked.keys())if(!titles.has(element))restore(element);
        for(const [element,message] of titles){
          const previous=marked.get(element);
          const original=previous&&element.getAttribute('title')===previous.message?previous.original:element.getAttribute('title');
          marked.set(element,{original,message});
          if(element.getAttribute('title')!==message)element.setAttribute('title',message);
        }
        const signature=rows.length?JSON.stringify(rows):'';
        if(previous===signature)return;
        previous=signature;
        change(token,rows);
      }
      const observer=new MutationObserver(update);
      observer.observe(root,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['data-field','data-invalid','data-group','title','aria-invalid','aria-errormessage','id']});
      const stop=watchEffect(update,{flush:'post'});
      instances.set(root,()=>{observer.disconnect();stop();for(const row of marked.keys())restore(row);change(token,[]);});
    },
    beforeUnmount(root){instances.get(root)?.();instances.delete(root);}
  };
}

export function useInspectorFeedback(docs:ReturnType<typeof useDocuments>,activeNative:()=>NativeEditor,
  path:()=>string|undefined,show:()=>void,other:()=>LogEntry[]){
  const live=shallowReactive(new Map<symbol,Notice[]>());
  provide(key,{live,show});
  const invalid=computed(()=>new Map(activeNative().errors.filter(item=>item.level==='error')
    .map(item=>[JSON.stringify(item.keys),item.message])));
  const directive=propertyRejections((token,rows)=>{
    if(rows.length)live.set(token,rows);
    else live.delete(token);
  },()=>invalid.value);
  const problems=computed(()=>{
    const native=activeNative();
    const file=path()??'';
    const markers=other();
    if(!file)return markers;
    const biome=native.active&&native.biome?.primary===file;
    const address=(keys:(string|number)[])=>biome&&keys.length?[native.biomeSide,...keys]:keys;
    const rows=new Map<string,LogEntry>();
    const covered=new Map<string,Map<string,LogEntry>>();
    function cover(keys:(string|number)[],reason:string,row:LogEntry){
      const id=JSON.stringify(address(keys)),at=covered.get(id)??new Map<string,LogEntry>();
      at.set(reason,row);covered.set(id,at);
    }
    function add(message:Text|undefined,level:LogEntry['level']='error',label='',keys:(string|number)[]=[],target=file){
      if(!message)return;
      const text=display(message);
      const id=JSON.stringify(['inspector',target,keys,label,text]);
      const row:LogEntry={id,level,path:target,source:'Inspector',message:[target,label,text].filter(Boolean).join(', '),
        action:sourceAction(docs,target,target===file?address(keys):keys)};
      rows.set(id,row);
      return row;
    }
    if(native.active&&(native.path===file||biome)){
      add(native.state?.error);
      add(native.issue);
      add(native.renderError);
      const pack=native.rendering;
      if(pack?.hint&&!markers.some(({message:m})=>typeof m==='object'&&m.key==='errors.file'&&
        m.params?.path===pack.path&&JSON.stringify(m.params.reason)===JSON.stringify(pack.hint)))
        add(pack.hint,'warning','',[],pack.path);
      if(native.report?.issues.length)add(t('native.partial'),'warning');
      for(const item of native.errors){
        const row=add(item.message,item.level,item.path,item.keys);
        const {finding}=item;
        if(!row||!finding||!item.keys.length)continue;
        // Monaco may already have localized the server message from Diagnostic.data.
        for(const text of new Set([item.message,display(finding.message,'en-US')]))
          cover(item.keys,'Bedrock/'+finding.code+'/'+text,row);
        if(finding.message.key==='native.commandLine'&&typeof finding.message.params?.reason==='string')
          cover(item.keys,'MCTools/'+finding.message.params.reason,row);
      }
    }
    const model=docs.current.value?.path===file&&docs.current.value.model;
    const itemMessages=new Set<string>();
    let tree:ReturnType<typeof parseTree>;
    for(const list of live.values())for(const item of list){
      const kind=native.kind==='clientBiome'&&visualKinds.find(k=>k===item.field);
      if(kind){
        const {component,key}=visualSlot(kind);
        const value=native.data?.body?.components?.[component]?.[key];
        const keys=[clientRoot,'components',component,key];
        const row=add([item.message,value].filter(Boolean).join(', '),item.level,item.label,keys);
        if(row&&typeof value==='string')cover(keys,'resource/'+value,row);
      }else{
        const row=add(item.message,item.level,item.label,item.keys);
        if(!row||!item.code||item.keys?.[0]!=='minecraft:item')continue;
        for(const text of [item.message,item.alternate])if(text){
          itemMessages.add(text);
          cover(item.keys,'Bedrock/'+item.code+'/'+text,row);
        }
        // A visual issue can arrive before the language worker's marker.
        // Resolve the location immediately, then prefer its exact range.
        if(model){
          tree??=parseTree(model.getValue());
          const node=tree&&findNodeAtLocation(tree,item.keys);
          if(node){
            const start=model.getPositionAt(node.offset);
            row.location=start.lineNumber+':'+start.column;
          }
        }
      }
    }
    // Merge only reports about the same JSON node and diagnostic. Preserve the
    // precise Monaco jump. Saving, validation and the marker model stay untouched.
    if(!model||!covered.size)return [...rows.values(),...markers];
    const rest=markers.filter(entry=>{
      const marker=entry.marker;
      if(!marker&&entry.path===file&&!entry.action&&itemMessages.has(display(entry.message)))return false;
      if(!marker||marker.path!==(biome?native.path:file)||!(marker.source==='Bedrock'||marker.source==='MCTools'))return true;
      tree??=parseTree(model.getValue());
      const start=model.getOffsetAt({lineNumber:marker.startLineNumber,column:marker.startColumn});
      const end=model.getOffsetAt({lineNumber:marker.endLineNumber,column:marker.endColumn});
      const node=tree&&findNodeAtOffset(tree,start);
      if(!node||end>node.offset+node.length)return true;
      const code=typeof marker.code==='object'?marker.code.value:marker.code;
      const reason=marker.source==='MCTools'?'MCTools/'+marker.message:
        code==='resource'&&typeof node.value==='string'&&marker.message.includes('"'+node.value+'"')?
          'resource/'+node.value:'Bedrock/'+code+'/'+marker.message;
      const row=covered.get(JSON.stringify(getNodePath(node)))?.get(reason);
      if(!row||!entry.action)return true;
      if(entry.level==='error')row.level='error';
      if(!row.location||itemMessages.has(marker.message)){
        row.action={...entry.action,tooltip:marker.message};
        row.location=entry.location;
      }
      return false;
    });
    return [...rows.values(),...rest];
  });
  return {directive,problems};
}
