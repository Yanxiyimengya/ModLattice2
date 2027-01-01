import {msg} from '../../../i18n';
import {validLocale} from '../languages';
import type {PackWarnings} from '../compatibility/report';
import type {TargetLike} from '../compatibility/target';
import {sampleKeys} from '../compatibility/catalogKeys';
import {strictJson} from '../bedrock';

const catalog='texts/languages.json';
export const languageCatalog=(value:unknown):value is string[]=>
  Array.isArray(value) && value.every(validLocale);

// LANGFILES101–105 apply per pack. Never use the combined editor table as
// evidence for an export; it includes unregistered files and inferred locales.
export function validateLanguageFiles(files:Record<string,Uint8Array>,prefix:string,
  target:TargetLike,warnings:PackWarnings,layer?:{base:string;overrides:ReadonlyMap<string,Uint8Array>}) {
  const location=(path:string)=>(layer && !layer.overrides.has(path)?layer.base:prefix)+path;
  const path=location(catalog);
  const data=files[catalog];
  const changed=!layer || layer.overrides.has(catalog);
  if (!data) {
    if (!layer) warnings.add({path:location('manifest.json'),field:[],code:'LANGFILES101',message:msg('native.langMissing')});
    return;
  }
  const listed=strictJson(Buffer.from(data).toString('utf8'));
  if (!languageCatalog(listed)) {
    if (changed) warnings.block({path,field:[],code:'LANGFILES103',message:msg('errors.languageList')});
    return;
  }
  const keys=new Set<string>(),known=sampleKeys(target,'locale');
  if (changed && !listed.includes('en_US'))
    warnings.block({path,field:[],code:'LANGFILES102',message:msg('native.langEnglish')});
  if (changed) for (const [i,id] of listed.entries()) {
    if (keys.has(id)) {
      warnings.add({path,field:[i],code:'language',message:msg('native.langRepeat',{id})});
      continue;
    }
    keys.add(id);
    if (known.size && !known.has(id)) warnings.add({path,field:[i],code:'unverified',message:msg('native.localeUnverified',{id})});
    if (!Object.hasOwn(files,'texts/'+id+'.lang'))
      warnings.block({path,field:[i],code:'LANGFILES104',message:msg('native.langFile',{id})});
  }
  for (const name of Object.keys(files)) {
    const match=/^texts\/([^/]+)\.lang$/.exec(name);
    if (!match || !changed && !layer?.overrides.has(name)) continue;
    if (!listed.includes(match[1])) warnings.add({path:location(name),field:[],code:'LANGFILES105',
      message:msg('native.langOrphan',{id:match[1]})});
  }
}
