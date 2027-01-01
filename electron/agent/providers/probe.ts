import type {Profile} from '../protocol';
import {check} from '../core/data';
import {effortLevels,type Effort} from './effort';
import {remoteModel} from './remote';

// Explicit one-shot check. No project, tools, user prompt, stored history or
// response text enters the result. Acceptance alone cannot prove intensity.
export async function probeModel(profile:Profile,effort:Effort,credential:()=>Promise<string>){
  check(effortLevels(profile).includes(effort),'effort_rejected');
  const model=remoteModel({...profile,effort,credential});
  const signal=AbortSignal.timeout(45000);
  let thinking=false,answered=false,finished=false;
  for await(const ev of model.stream({
    instructions:'Return just the answer.',history:[{goal:'17*29=?',turns:[]}],tools:[],maxOutput:256,outputLimit:256
  },{signal,assertCurrent:()=>signal.throwIfAborted(),authorizeSend:destination=>check(destination===profile.endpoint,'denied')})){
    if(ev.type==='thinking'&&ev.text.trim())thinking=true;
    if(ev.type==='text'&&ev.text.trim())answered=true;
    if(ev.type==='end')finished=true;
  }
  check(finished&&(answered||thinking),'incomplete');
  return thinking?'thinking':'accepted';
}
