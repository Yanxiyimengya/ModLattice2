import { Worker } from 'node:worker_threads';
import path from 'node:path';
import { failure } from '../i18n';
import type {ReferenceTarget,ScriptReference} from '../application/scriptHelp';

// Parse the bundled .d.ts files off the main thread and share the last request.
export function referenceReader() {
  let last:{key:string; task:Promise<ScriptReference>}|undefined;
  return (target:ReferenceTarget)=>{
    const key=JSON.stringify(target);
    if(last?.key===key)return last.task;
    const task=new Promise<ScriptReference>((resolve,reject)=>{
      const worker=new Worker(path.join(__dirname,'../platforms/bedrock/language/reference.js'),{workerData:target,execArgv:[]});
      worker.once('message',resolve);
      worker.once('error',reject);
      worker.once('exit',()=>reject(failure('errors.failed')));
    });
    last={key,task};
    void task.catch(()=>{if(last?.task===task)last=undefined;});
    return task;
  };
}
