import {findNodeAtLocation,parseTree} from 'jsonc-parser';
import {documentJson,patch} from '../bedrock';
import {failure} from '../../../i18n';
import type {Field} from '../references/graph';

const path='features/edit.json';
export const featureData=(text:string)=>documentJson(path,text);
export const changeField=(text:string,keys:Field,value:unknown)=>patch(text,keys,value,path);
export const blockName=(id:unknown):id is string=>typeof id==='string' && id.length<=255 && /^(?:[a-z0-9_.-]+:)?[a-z0-9_.-]+$/.test(id);

function token(text:string,field:Field) {
  const root=parseTree(text);
  const node=root && findNodeAtLocation(root,field);
  if (!node) throw failure('errors.fieldStructure');
  return node;
}

// Use only after validating the old and new shapes. Preserve surrounding
// tokens when converting a name to a descriptor or wrapping a single block.
export function setToken(text:string,field:Field,replacement:string) {
  const node=token(text,field);
  return text.slice(0,node.offset)+replacement+text.slice(node.offset+node.length);
}
export function rawToken(text:string,field:Field) {
  const node=token(text,field);
  return text.slice(node.offset,node.offset+node.length);
}

// Rename a single known property without serializing its children.
export function renameKey(text:string,field:Field,name:string) {
  const key=token(text,field).parent?.children?.[0];
  if (key?.type!=='string' || key.value!==field.at(-1)) throw failure('errors.fieldStructure');
  return text.slice(0,key.offset)+JSON.stringify(name)+text.slice(key.offset+key.length);
}

// A large number or extension in another rule must survive a reorder
// exactly, including when it would lose precision in JSON.stringify().
export function moveElement(text:string,field:Field,index:number,to:number) {
  const array=token(text,field);
  const start=Math.min(index,to),end=Math.max(index,to);
  const nodes=array.children?.slice(start,end+1);
  if (array.type!=='array' || start<0 || !Number.isInteger(start) || !Number.isInteger(end) ||
      !nodes || nodes.length!==end-start+1) throw failure('errors.fieldStructure');
  const values=nodes.map(n=>text.slice(n.offset,n.offset+n.length));
  values.splice(to-start,0,...values.splice(index-start,1));
  let result='',prev=0;
  for (const [i,node] of nodes.entries()) {
    result+=text.slice(prev,node.offset)+values[i];
    prev=node.offset+node.length;
  }
  return result+text.slice(prev);
}

export function editFeature(raw:string,edit:(text:string,data:unknown)=>string) {
  const text=raw.replace(/^\uFEFF/,'');
  const result=edit(text,featureData(text));
  if (result===text) throw failure('native.noChange');
  featureData(result);
  return raw.slice(0,raw.length-text.length)+result;
}
