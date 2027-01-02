import {ProjectVfs,type Mount,type Location,type FileLink} from '../../../vfs/filesystem';
import {registryPaths,type rows} from './codec';
import type { Member } from './schema';

// Existing files are indexed by their actual pack membership. Only *new*
// paths use the directory routing rules. Preserve imported multi-pack worlds.
const directories={
  behavior:['items','blocks','entities','loot_tables','trading','recipes','scripts','functions','structures',
    'spawn_rules','features','feature_rules','biomes','dimensions','worldgen','dialogue','cameras'],
  resource:['textures','sounds','models','animations','animation_controllers','particles','entity','attachables',
    'render_controllers','texts','ui','fogs','materials','font','shaders','sounds.json','blocks.json','terrain_texture.json'],
};
export function authoringMounts(members:readonly Member[],managed=false):Mount[]{
  const split=members.some(m=>m.role==='behavior'||m.role==='resource');
  return members.map(({id,role,root}):Mount=>{
    const privateRoots=root?[]:['lattice','Sources'];
    if(role==='world'||role==='loose')return {id,root,prefix:'',directories:split?[]:undefined,privateRoots};
    const many=members.some(m=>m.id!==id&&m.role===role);
    const prefix=many?'packs/'+id+'/':'';
    const names:Record<string,string>={'manifest.json':'packs/'+role+'/manifest.json','pack_icon.png':'packs/'+role+'/icon.png'};
    if(managed){
      delete names['manifest.json'];
      privateRoots.push('manifest.json',...Object.values(registryPaths));
    }
    if(role==='behavior')Object.assign(names,{animations:'logic/animations',animation_controllers:'logic/animation_controllers',
      texts:'logic/locales'});
    else names.texts='locales';
    return {id,root,prefix,directories:many?undefined:directories[role],names,privateRoots};
  });
}

export function authoringFiles(index:ReturnType<typeof rows>){
  const locations=new Map<string,Location>();
  const links=new Map<string,FileLink[]>();
  for(const [path,{owner,file,record}] of index.files){
    locations.set(path,{id:file.id,owner,member:file.member});
    if(file.codec!=='json'||(record.kind!=='item'&&record.kind!=='block'))continue;
    const fields:FileLink[]=[];
    for(const slot of file.slots){
      if(slot.field!=='reference'||slot.form!=='atlasKey'||slot.position!=='value')continue;
      const ref=index.records.get(slot.owner)?.references.find(r=>r.role===slot.role);
      const target=ref&&index.owners.get(ref.target);
      if(target?.record.kind==='texture')fields.push({field:slot.at,target:target.file.id,token:slot.token});
    }
    if(fields.length)links.set(file.id,fields);
  }
  return new ProjectVfs(locations,authoringMounts(index.layout.members,index.layout.generatedPacks),links);
}
