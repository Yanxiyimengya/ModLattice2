// Standalone utility process. No host functions or Node modules in the guest.
import {getQuickJS,shouldInterruptAfterDeadline} from 'quickjs-emscripten';
import type {PluginJob} from '../application/extensions';

async function run(job:PluginJob) {
  const vm=(await getQuickJS()).newContext();
  try {
    vm.runtime.setMemoryLimit(16*1024*1024);
    vm.runtime.setMaxStackSize(384*1024);
    vm.runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now()+500));
    const modules=new Map(job.modules.map(m=>[m.name,m]));
    const deny=()=>({error:Error('Undeclared import')});
    vm.runtime.setModuleLoader(name=>modules.get(name)?.source??deny(),(from,name)=>{
      if(from==='host'&&name==='entry')return job.entry;
      return modules.get(from)?.imports.find(([key])=>key===name)?.[1]??deny();
    });
    const source='import {run} from "entry";globalThis.response=JSON.stringify(run('+
      JSON.stringify({maxStackSize:job.maxStackSize})+'))';
    vm.unwrapResult(vm.evalCode(source,'host',{type:'module'})).dispose();
    const result=vm.unwrapResult(vm.evalCode('globalThis.response','result',{type:'global'}));
    try {
      if(vm.typeof(result)==='string'){
        const text=vm.getString(result);
        if(Buffer.byteLength(text)<=1024)return text;
      }
      return '';
    } finally {result.dispose();}
  } finally {vm.dispose();}
}
process.parentPort.once('message',event=>{
  run(event.data).then(text=>process.parentPort.postMessage(text),()=>process.parentPort.postMessage(''));
});
