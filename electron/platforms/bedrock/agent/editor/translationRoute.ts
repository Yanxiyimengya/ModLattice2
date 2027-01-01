import { Fault, digest } from '../../../../agent/node/data';
import { object, safeKey, safeResult, type Dict } from '../../../../agent/core/data';
import type { Catalog } from '../../bedrock';
import { languageSide, languageScope, texts, validKey, validLocale, validTranslation, type LanguagePack } from '../../languages';
import {langLine} from '../../localization';

interface LanguageTarget {pack:LanguagePack; locale:string}
export function languageTarget(path:string,catalog:Catalog):LanguageTarget|undefined {
  for (const pack of ['rp','bp'] as const) {
    const scope=languageScope(catalog,pack);
    if (!scope || !path.startsWith(texts(scope.roots))) continue;
    const file=path.slice(texts(scope.roots).length);
    const locale=file.endsWith('.lang')?file.slice(0,-5):'';
    if(validLocale(locale)) return {pack,locale};
  }
}

function cell(key:string,value:string,locale:string) {
  return validKey(key)&&safeKey(key)&&key.length<=180&&validTranslation(value)&&value.length<=600
    ? {key,value,locale} : undefined;
}

export function localizedNameFault(input:Dict,key:string,catalog:Catalog):never {
  const pack=languageSide(catalog.roots);
  const table=catalog.languages;
  const locale=table.locales.length===1?table.locales[0]:undefined;
  const c=locale&&typeof input.name==='string'?cell(key,input.name,locale):undefined;
  // Multiple fields or ambiguous locale cannot be settled by one translation.
  const exact=c && catalog.objects.filter(e=>e.translation===key).length<=1 &&
    Object.keys(input).every(k=>['resource','name','save'].includes(k));
  let keyHint='';
  try { if(validKey(key)&&safeKey(key)&&key.length<=180){safeResult(key);keyHint=', key '+key;} } catch {}
  throw new Fault('unsupported',false,
    'This item stores a translation key. Keep it. Use translation_edit for pack '+pack+
    keyHint+'. Choose the intended locale; this tool saves actual language cells.',
    undefined,{tool:'translation_edit',...(exact?{input:{pack,cells:[c]}}:{})});
}

function cellsFor(input:Dict,target:LanguageTarget,text:string,dirty:boolean,catalog:Catalog):Dict[]|undefined {
  // Only an exact whole-line saved replacement or insertion of plain cells
  // has a demonstrably equivalent translation operation. No comments,
  // key removal, dirty buffers, partial lines, or arbitrary text transformations.
  const edits=input.edits;
  if(dirty||input.save!==true||!Array.isArray(edits)||edits.length!==1||
    !Object.keys(input).every(k=>['path','hash','save','edits'].includes(k)) ||
    input.hash!==undefined&&input.hash!==digest(text))return;
  const edit=edits[0];
  if(!object(edit)||!Object.keys(edit).every(k=>['find','replace'].includes(k))||
     typeof edit.find!=='string'||typeof edit.replace!=='string'||!edit.find||!edit.replace||
     !edit.find.endsWith('\n')||!edit.replace.endsWith('\n'))return;
  const from=edit.find.replace(/\r\n/g,'\n'), to=edit.replace.replace(/\r\n/g,'\n');
  const current=text.replace(/\r\n/g,'\n');
  const at=current.indexOf(from);
  if(at<0||at>0&&current[at-1]!=='\n'||current.indexOf(from,at+1)>=0)return;
  const parse=(lines:string)=>{
    const rows=new Map<string,string>();
    for(const line of lines.slice(0,-1).split('\n')){
      const split=line.indexOf('='),key=line.slice(0,split),value=line.slice(split+1);
      if(split<1||!cell(key,value,target.locale)||rows.has(key))return;
      rows.set(key,value);
    }
    return rows;
  };
  const before=parse(from),after=parse(to);
  if(!before||!after||[...before.keys()].some(k=>!after.has(k)))return;
  const table=languageScope(catalog,target.pack)?.languages;
  if(!table||table.error)return;
  if([...before].some(([k,v])=>table.strings[k]?.[target.locale]!==v))return;
  if([...after.keys()].some(k=>!before.has(k)&&table.strings[k]?.[target.locale]!==undefined))return;
  // Duplicate native keys can have a different first-match versus catalog
  // lookup meaning. Do not declare a cell substitution equivalent in that case.
  const occurrences=new Map<string,number>();
  for(const line of current.replace(/^\uFEFF/,'').split('\n')){
    const key=line.match(langLine)?.[1];
    if(key&&after.has(key))occurrences.set(key,(occurrences.get(key)??0)+1);
  }
  if([...after.keys()].some(k=>(occurrences.get(k)??0)!==(before.has(k)?1:0)))return;
  const changed=[...after].filter(([k,v])=>before.get(k)!==v)
    .map(([key,value])=>({locale:target.locale,key,value}));
  return changed.length>0&&changed.length<=32?changed:undefined;
}

export function languageDocumentFault(input:Dict,target:LanguageTarget,text:string,dirty:boolean,catalog:Catalog):never {
  const cells=cellsFor(input,target,text,dirty,catalog);
  throw new Fault('wrong_resource',false,
    'This is a language table, not an ordinary source document. Use translation_edit with pack '+target.pack+
    ', locale '+target.locale+' and explicit key/value cells; do not edit the file through document_edit.',
    undefined,{tool:'translation_edit',...(cells?{input:{pack:target.pack,cells}}:{})});
}
