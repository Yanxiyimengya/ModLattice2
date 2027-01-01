import {safeStorage} from 'electron';
import {existsSync,readFileSync,renameSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {agentFolder,secureStorage} from '../../agent/preferences';
import {check,Fault,uid} from '../../agent/node/data';
import {configure,editable,type ServerConfig} from '../../agent/mcp/config';
import type {ServerStore} from '../../agent/mcp/manager';

// Desktop-only. Neither project files nor model output can configure a process.
export function desktopServers(current:()=>boolean):ServerStore{
  const file=join(agentFolder(),'mcp.bin');
  const load=()=>existsSync(file)?readFileSync(file):Buffer.alloc(0);
  let baseline:Buffer=load();
  return {
    read(){
      if(!baseline.length)return [];
      check(secureStorage(),'not_ready');
      try{
        const saved:ServerConfig[]=JSON.parse(safeStorage.decryptString(baseline));
        check(Array.isArray(saved)&&saved.length<=24,'corrupt');
        return saved.map(c=>{
          check(/^[0-9a-f-]{36}$/.test(c.id)&&Array.isArray(c.disabled)&&c.disabled.every(k=>typeof k==='string'),'corrupt');
          const input=editable(c);
          if(input.transport==='stdio')input.env=c.env;
          else input.headers=c.headers;
          return {...configure(input),id:c.id,disabled:c.disabled};
        });
      }catch{throw new Fault('corrupt');}
    },
    write(configs){
      check(current()&&secureStorage(),'not_ready');
      check(load().equals(baseline),'conflict');
      const tmp=file+'.'+uid();
      const sealed=safeStorage.encryptString(JSON.stringify(configs));
      writeFileSync(tmp,sealed,{flag:'wx',mode:0o600});
      renameSync(tmp,file);
      baseline=sealed;
    },
    assertCurrent(){
      check(current()&&load().equals(baseline),'scope_changed');
    },
  };
}
