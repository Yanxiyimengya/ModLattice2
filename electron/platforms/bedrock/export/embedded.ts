import {strictJson} from '../bedrock';
import {groupMembers} from '../native/worldPacks';
import {packIdentity,type PackIdentity} from '../native/manifest';

type Files=Record<string,Uint8Array>;
export interface EmbeddedPack {
  prefix:string;
  role:'behavior'|'resource';
  entries:{path:string;folder:false}[];
  bytes:Files;
  identity?:PackIdentity;
}
interface Group {behavior?:EmbeddedPack;resource?:EmbeddedPack}
const decoder=new TextDecoder('utf-8',{fatal:true});

// Separate namespaces before scanning files. An override in a second pack
// is not a duplicate definition within the first. Use actual manifest links,
// never a folder name or the order of the two activation lists, to pair packs.
export function embeddedGroups(files:Files):Group[] {
  const members=new Map<string,EmbeddedPack>();
  for (const [path,bytes] of Object.entries(files)) {
    const item=/^((behavior|resource)_packs\/[^/]+\/)(.+)$/.exec(path);
    if (!item) continue;
    const [,prefix,role,name]=item;
    let member=members.get(prefix);
    if (!member) {
      member={prefix,role:role==='behavior'?'behavior':'resource',entries:[],bytes:Object.create(null)};
      members.set(prefix,member);
    }
    if (name==='manifest.json') {
      try {member.identity=packIdentity(path,strictJson(decoder.decode(bytes)))}
      catch { /* Normal packaging reports a path-specific manifest error. */ }
    }
    member.entries.push({path,folder:false});
    member.bytes[path]=bytes;
    delete files[path];
  }
  return groupMembers([...members.values()]);
}
