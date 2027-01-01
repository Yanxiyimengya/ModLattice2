// Workbench.canLeave can be cancelled. Delay dependent reads until the
// decision is known, and never dispatch a queued read after unmount.
export function previewReads<T>(load:(file:string)=>Promise<T>, closed:()=>Error) {
  let destroyed=false;
  let gate:Promise<void>|undefined;
  let resume:(()=>void)|undefined;
  function pause(value:boolean) {
    if(value){
      if(!destroyed&&!gate)gate=new Promise<void>(resolve=>{resume=resolve;});
    } else {
      gate=undefined;
      resume?.();
      resume=undefined;
    }
  }
  async function read(file:string) {
    while(gate)await gate;
    if(destroyed)throw closed();
    return load(file);
  }
  return {read,pause,dispose(){destroyed=true;pause(false);}};
}
