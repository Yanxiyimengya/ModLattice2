// Entry point for the local Node child, never imported by the desktop.
// No guest functions, module loaders, process handles or disk mounts cross
// the WebAssembly boundary. Only bounded JSON text enters and leaves it.
import {getQuickJS,shouldInterruptAfterDeadline} from 'quickjs-emscripten';

async function main() {
  let payload='';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) payload+=chunk;
  const {source,files,args}=JSON.parse(payload);
  const engine=await getQuickJS();
  const vm=engine.newContext();
  try {
    vm.runtime.setMemoryLimit(48*1024*1024);
    vm.runtime.setMaxStackSize(384*1024);
    vm.runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now()+12000));
    const init=[
      '"use strict";',
      'const files=Object.freeze(JSON.parse('+JSON.stringify(JSON.stringify(files))+'));',
      'const process=Object.freeze({argv:'+JSON.stringify(['node','project.js',...args])+',env:Object.freeze({})});',
      'const output=Object.create(null), logs={stdout:"",stderr:"",truncated:false};',
      'const print=(key,values)=>{const line=values.map(v=>typeof v==="string"?v:JSON.stringify(v)).join(" ")+"\\n";',
      '  if(logs[key].length+line.length>4000) logs.truncated=true; logs[key]=(logs[key]+line).slice(0,4000);};',
      'const console={log:(...v)=>print("stdout",v),error:(...v)=>print("stderr",v),warn:(...v)=>print("stderr",v)};',
      'const fs=Object.freeze({readFileSync(path){if(!Object.hasOwn(files,path))throw Error("Input not granted");return files[path]},',
      '  writeFileSync(path,value){if(!Object.hasOwn(files,path))throw Error("Output not granted");output[path]=String(value)}});',
      'const require=name=>{if(name==="fs"||name==="node:fs")return fs;throw Error("Module not granted")};'
    ].join('\n');
    vm.unwrapResult(vm.evalCode(init,'scope.js',{type:'global'})).dispose();
    vm.unwrapResult(vm.evalCode('(function(){\n"use strict";\n'+source+'\n})();void 0','project.js',{type:'global'})).dispose();
    // Promise callbacks must finish in this same runtime and time budget.
    vm.unwrapResult(vm.runtime.executePendingJobs());
    const result=vm.unwrapResult(vm.evalCode('JSON.stringify({stdout:logs.stdout,stderr:logs.stderr,truncated:logs.truncated,output})'));
    try {
      const value=vm.getString(result);
      if (Buffer.byteLength(value)>16000) throw Error('Output exceeds 16000 bytes');
      process.stdout.write(value);
    } finally {result.dispose();}
  } finally { vm.dispose(); }
}
main().catch(error=>{
  process.exitCode=1;
  process.stderr.write(String(error?.message??'Script failed').slice(0,800));
});
