import path from 'node:path';
import {readdir} from 'node:fs/promises';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {digest,readBytes,writeDisk} from '../files';
import {loaders,javaTarget,javaVersions} from '../application/itemTargets';
import {dictionary,targetId} from '../runtime/store';
import {validUUID} from '../platforms/bedrock/native/manifest';
import {packScope,receipts} from '../platforms/bedrock/runtime/config';
import {removeTestPacks} from '../platforms/bedrock/runtime/deploy';
import {detectTargets} from '../platforms/bedrock/runtime/windows';
import {instanceName,removeTestMods,javaScope} from '../platforms/java/runtime';

// A Java child can outlive the window or belong to another editor process.
async function activeJavaInstances(){
  if(process.platform!=='win32')return new Set<string>();
  const exe=path.join(process.env.SystemRoot!,'System32/WindowsPowerShell/v1.0/powershell.exe');
  const query=`$ErrorActionPreference='Stop'; Get-CimInstance Win32_Process -Filter "Name='java.exe' OR Name='javaw.exe'" |
    Where-Object { $_.CommandLine -like '*@client.args*' -or $_.CommandLine -like '*-Dmodlattice.instance=*' } | ForEach-Object {
      if ($_.CommandLine -match '-Dmodlattice[.]instance=([a-z]+-[0-9a-f]{16})') { $Matches[1] } else { '*' }
    }`;
  const {stdout}=await promisify(execFile)(exe,['-NoProfile','-NonInteractive','-Command',query],{windowsHide:true,timeout:8000});
  return new Set(stdout.trim().split(/\s+/));
}

export async function cleanupTestDeployments(userData:string,detect=detectTargets,active=activeJavaInstances){
  const records=(await readdir(userData)).filter(name=>/^runtime-[a-f0-9]{64}\.json$/.test(name));
  const issues:unknown[]=[];
  let targets:ReturnType<typeof detect>|undefined,java:ReturnType<typeof active>|undefined;
  for(const name of records){
    const file=path.join(userData,name);
    try{
      const raw=await readBytes(file,4*1024*1024);
      const data:unknown=JSON.parse(raw.toString('utf8'));
      if(!dictionary(data)||data.version!==1||!validUUID(data.owner)||!dictionary(data.deployments))continue;
      let changed=false;
      for(const [scope,receipt] of Object.entries(data.deployments)){
        try{
          if(scope.startsWith('bedrock:')){
            const shared=(await (targets??=detect())).filter(t=>targetId('bedrock',packScope(t.packs))===scope);
            if(!shared.length||shared.some(t=>t.running))continue;
            await removeTestPacks(shared[0].packs,data.owner,receipts(receipt));
          }else{
            const pair=javaVersions.flatMap(mc=>loaders.filter(l=>javaTarget(mc).loaders[l]).map(loader=>({mc,loader})))
              .find(({mc,loader})=>targetId('java',javaScope(loader,mc))===scope);
            if(!pair)continue;
            const {mc,loader}=pair;
            const running=await (java??=active());
            if(running.has('*')||running.has(instanceName(loader,data.owner,mc)))continue;
            await removeTestMods(userData,loader,data.owner,receipt,mc);
          }
          delete data.deployments[scope];
          changed=true;
        }catch(error){issues.push(error);}
      }
      if(changed&&(await writeDisk(file,Buffer.from(JSON.stringify(data)),digest(raw))).status!=='saved')
        issues.push(new Error('Deployment record changed: '+name));
    }catch(error){issues.push(error);}
  }
  return issues;
}
