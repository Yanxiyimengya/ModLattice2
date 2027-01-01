import { read as readField } from '../../../serialization/values';
import {patch,strictJson} from '../bedrock';
import {failure} from '../../../i18n';
import {declarations,folderName,subpackFindings,type SubpackRow} from './subpacks';

export type SubpackEdit={action:'add'|'update';folder:string;name:string;memoryTier:number}|{action:'unlink';folder:string};

export function patchSubpack(source:string,edit:SubpackEdit) {
  const doc=strictJson(source);
  const invalid=()=>failure('native.subpackEditDenied');
  if (!folderName(edit.folder) || doc?.format_version!==2 || !Array.isArray(doc.modules) ||
      !doc.modules.some((m:unknown)=>readField(m,'type')==='resources') || doc.subpacks!==undefined && !Array.isArray(doc.subpacks)) throw invalid();
  const items:SubpackRow[]=doc.subpacks??[];
  const i=items.findIndex(r=>r?.folder_name===edit.folder);
  let text=source;
  if (edit.action==='unlink') {
    if (i<0) throw invalid();
    text=patch(text,items.length===1?['subpacks']:['subpacks',i],undefined);
  } else {
    if (typeof edit.name!=='string' || !edit.name.trim() || edit.name.length>160 || /[\x00-\x1f]/.test(edit.name) ||
        !Number.isSafeInteger(edit.memoryTier) || edit.memoryTier<0) throw invalid();
    if (edit.action==='add' && i<0) {
      text=patch(text,['subpacks',items.length],{folder_name:edit.folder,name:edit.name,memory_tier:edit.memoryTier});
    } else if (edit.action==='update' && i>=0) {
      text=patch(text,['subpacks',i,'name'],edit.name);
      text=patch(text,['subpacks',i,'memory_tier'],edit.memoryTier);
    } else throw invalid();
  }
  const issue=subpackFindings(strictJson(text),true).find(i=>i.level==='error');
  if (issue) throw failure('errors.file',{path:issue.path.join('.'),reason:issue.message});
  if (text===source) throw invalid();
  return text;
}

// Recover a single allowed operation from the proposed bytes. Replay it onto
// the actual source and compare the entire text before allowing Agent writes.
export function subpackChange(before:string,after:string):SubpackEdit|undefined {
  const norm=(v:string)=>v.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
  const prev=norm(before),next=norm(after);
  if (prev===next) return;
  try {
    const a=declarations(strictJson(prev)),b=declarations(strictJson(next));
    let edit:SubpackEdit;
    if (b.length===a.length-1) {
      const removed=a.find((d,i)=>d.folder_name!==b[i]?.folder_name);
      if (!removed) return;
      edit={action:'unlink',folder:removed.folder_name};
    } else {
      const item=b.find((d,i)=>!a[i] || a[i].name!==d.name || a[i].memory_tier!==d.memory_tier);
      if (!item) return;
      edit={action:b.length===a.length+1?'add':'update',folder:item.folder_name,name:item.name,memoryTier:item.memory_tier};
    }
    if (norm(patchSubpack(prev,edit))===next) return edit;
  } catch {return;}
}
