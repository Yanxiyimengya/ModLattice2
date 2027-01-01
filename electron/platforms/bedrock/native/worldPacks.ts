import { isObject, read as readField } from '../../../serialization/values';
import {packIdentity,type PackIdentity} from './manifest';

interface Member {
  role:'behavior'|'resource';
  identity?:PackIdentity;
}
export interface WorldPack {
  role:Member['role'];
  id:string;
  version?:string;
  prefix:string;
  partner?:string;
}
export const worldManifestPath=/^((behavior|resource)_packs\/[^/]+\/)manifest\.json$/;
export function worldMember(path:string,doc:unknown) {
  const match=worldManifestPath.exec(path);
  if (!match || !isObject(doc) || !Array.isArray(doc.modules)) return;
  const role:Member['role']=match[2]==='behavior'?'behavior':'resource';
  if (!doc.modules.some((m:unknown)=>role==='behavior'?readField(m,'type')==='data'||readField(m,'type')==='script':readField(m,'type')==='resources')) return;
  return {role,prefix:match[1],identity:packIdentity(path,doc)};
}

// Only one-to-one links can be exported as a pair without choosing between
// multiple possible definitions. Other pack dependencies remain external.
export function groupMembers<T extends Member>(all:T[]) {
  const result:{behavior?:T;resource?:T}[]=[];
  const byId=new Map<string,T|null>();
  const links=new Map<T,Set<T>>();
  for (const m of all) {
    const key=m.identity?.id;
    if (key) byId.set(key,byId.has(key)?null:m);
    links.set(m,new Set());
  }
  for (const m of all) for (const dep of m.identity?.dependencies??[]) {
    const peer=byId.get(dep.id);
    if (!peer || peer.role===m.role) continue;
    links.get(m)!.add(peer);
    links.get(peer)!.add(m);
  }
  const used=new Set<T>();
  for (const behavior of all) if (behavior.role==='behavior') {
    const peers=links.get(behavior)!;
    const resource=peers.size===1?[...peers][0]:undefined;
    if (resource && links.get(resource)!.size===1) {
      used.add(resource);
      result.push({behavior,resource});
    } else result.push({behavior});
  }
  for (const resource of all) if (resource.role==='resource' && !used.has(resource)) result.push({resource});
  return result;
}
export function worldPackIndex(members:ReturnType<typeof worldMember>[]):WorldPack[] {
  const rows=members.filter((m):m is NonNullable<typeof m>=>!!m);
  const counts=new Map<string,number>();
  for (const {identity:{id}} of rows) if (id) counts.set(id,(counts.get(id)??0)+1);
  const result:WorldPack[]=[];
  for (const group of groupMembers(rows)) {
    for (const member of [group.behavior,group.resource]) if (member) {
      const {role,prefix,identity:{id,version}}=member;
      if (!id || counts.get(id)!==1) continue;
      const peer=(role==='behavior'?group.resource:group.behavior)?.identity.id;
      result.push({id,role,prefix,version,...peer&&counts.get(peer)===1?{partner:peer}:{}});
    }
  }
  return result;
}
