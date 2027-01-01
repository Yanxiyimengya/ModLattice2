import {applyEdits,modify} from 'jsonc-parser';
import {check,object,record} from '../../../../agent/core/data';
import {str} from '../../../../agent/core/schema';
import {documentJson} from '../../bedrock';

export const particleEdit=str(32768,'JSON string. Replace named entries under components, curves or events. null removes an entry. Optional material and texture. Example {"components":{"minecraft:particle_initial_speed":[0,2,0]}}.');

// Only the named fields of an existing effect may change. Keep identifiers,
// format, unrelated entries and surrounding JSONC untouched. Molang fields
// may switch between numbers, strings and vectors.
export function editParticle(path:string,text:string,raw:string){
  const changes=record(raw,32768);
  const effect=documentJson(path,text).particle_effect;
  check(object(effect)&&object(effect.components),'wrong_resource');
  let count=0;
  function replace(keys:string[],value:unknown){
    check(++count<=32,'too_large');
    const edits=modify(text,['particle_effect',...keys],value===null?undefined:value,{
      formattingOptions:{insertSpaces:!text.includes('\n\t'),tabSize:2,eol:text.includes('\r\n')?'\r\n':'\n'},
    });
    text=applyEdits(text,edits);
  }
  for(const [group,fields] of Object.entries(changes)){
    if(group==='material'||group==='texture'){
      check(typeof fields==='string'&&fields.length>0&&fields.length<=256,'bad_args');
      replace(['description','basic_render_parameters',group],fields);
      continue;
    }
    check(['components','curves','events'].includes(group)&&object(fields),'bad_args');
    for(const [key,value] of Object.entries(fields)){
      check(key.length>0&&key.length<=192&&(group!=='components'||/^minecraft:(particle|emitter)_[a-z0-9_]+$/.test(key)),'bad_args');
      if(value===null)check(object(effect[group])&&Object.hasOwn(effect[group],key),'bad_args');
      replace([group,key],value);
    }
  }
  check(count,'bad_args');
  documentJson(path,text);
  return text;
}
