import {isIPv4} from 'node:net';
import {check} from '../node/data';
import {configure,type ServerConfig} from './config';

// Host-only factory. No UI, IPC registration, persistence or network activity.
export function modelLatticeConfig(ip:string,port:number,apiKey:string):ServerConfig {
  check(isIPv4(ip)&&Number.isInteger(port)&&port>0&&port<=65535,'bad_args');
  check(typeof apiKey==='string'&&apiKey.length>=24&&/^[A-Za-z0-9._~+\/-]+=*$/.test(apiKey),'bad_args');
  return configure({
    name:'ModelLattice',transport:'http',url:'https://'+ip+':'+port+'/mcp',
    headers:{Authorization:'Bearer '+apiKey},
  });
}
