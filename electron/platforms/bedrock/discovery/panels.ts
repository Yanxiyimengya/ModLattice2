import {isObject} from '../../../serialization/values';
import {matchesType,type Property} from './properties';

// Prefer a discriminator, then the object branch covering the most existing keys.
// The form and its supplemental fields must select the same branch.
export function branchFor(spec:Property,value:unknown){
  if(!spec.choices)return spec;
  const options=spec.choices.filter(f=>matchesType(f,value));
  if(options.length>1&&isObject(value)){
    const tagged=options.find(f=>f.fields?.type?.values?.some(key=>key===value.type));
    if(tagged)return tagged;
    const score=(f:Property)=>Object.keys(value).filter(k=>Object.hasOwn(f.fields??{},k)).length;
    return options.sort((a,b)=>score(b)-score(a))[0];
  }
  return options.find(f=>!f.values||f.values.some(x=>x===value))??options[0];
}

// Only remove fields already owned by a specialized control. Keep the path
// rooted in the original document, so an edit never replaces sibling data.
export function uncovered(spec:Property|undefined,value:unknown,owned:readonly string[],allowed?:readonly string[]){
  if(!spec||!isObject(value))return;
  const selected=branchFor(spec,value);
  if(!selected?.fields)return;
  const take=(k:string)=>!owned.includes(k)&&(!allowed||allowed.includes(k));
  const fields=Object.fromEntries(Object.entries(selected.fields).filter(([k])=>take(k)));
  if(!Object.keys(fields).length)return;
  return {
    spec:{...selected,fields,required:selected.required?.filter(take)},
    value:Object.fromEntries(Object.entries(value).filter(([k])=>take(k)))
  };
}
