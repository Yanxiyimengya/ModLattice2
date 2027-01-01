import { randomUUID } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { digest, safeName, writeDisk } from '../../files';
import { entry, exists, makeFolder } from '../node/files';
import { ProjectError } from '../../kernel';
import type { RuntimeEvent } from '../../runtime/protocol';
import { approvedSave, inside, requireOutsideProjects } from './writes';
import type { ConnectionHost, WorkspaceService } from '../../application/capabilities';

type WorkspaceFactory=(data:string,destinations:Set<string>,approved:Set<string>,notify:()=>void,
  publish:undefined,report:(event:RuntimeEvent)=>void,resetAgent:undefined,defaultFolder:()=>undefined)=>WorkspaceService;

function requireGrant(granted:unknown,code='denied'):asserts granted {
  if(!granted)throw new ProjectError(code);
}

export function nodeConnection(createWorkspace:WorkspaceFactory):ConnectionHost {
  return {
    uuid:randomUUID,
    approvedSave,
    digestText(text) {
      const bytes=Buffer.from(text);
      requireGrant(bytes.length<=4*1024*1024&&bytes.toString('utf8')===text,'document-limit');
      return {hash:digest(bytes),bytes:bytes.length};
    },
    async open(options,report) {
      const root = resolve(options.root), data = resolve(options.data);
      const from = options.from && resolve(options.from);
      requireGrant(!inside(root, data) && !inside(data, root));
      if (from) requireGrant(!inside(from, root) && !inside(root, from) && !inside(from, data));
      await makeFolder(data);

      const service=createWorkspace(data,new Set([dirname(root)]),new Set([root]),()=>{},undefined,report,undefined,()=>undefined);
      try {
        const creating = options.create;
        let id: string;
        if (creating) {
          requireGrant(creating.name === basename(root) && safeName(creating.name) && !await exists(root), 'destination-exists');
          await entry(dirname(root), true);
          if (from) {
            // A directory is imported only on an explicit import command. The
            // normal open path has no authority to create a sibling project.
            if ((await lstat(from)).isDirectory()) {
              await entry(from, true);
              requireGrant(!await exists(join(from,'modlattice.json')),'invalid-source');
              id=(await service.importDirectory(from,root)).id;
            } else {
              await entry(from, false);
              id=(await service.importArchive(from,root,creating,options.member)).id;
            }
          } else id = (await service.api.createProject(dirname(root), creating)).id;
        } else {
          requireGrant(!from && await exists(join(root, 'modlattice.json')), 'native-project-required');
          id = (await service.api.openProject(root)).id;
        }

        return {service,id,root};
      } catch(error) {
        service.dispose();
        throw error;
      }
    },
    async publish(file,pkg) {
      requireGrant(file.toLowerCase().endsWith('.' + pkg.extension.toLowerCase()) && safeName(basename(file)));
      await entry(dirname(file), true);
      requireOutsideProjects(file);
      await pkg.verify?.();
      const result = await writeDisk(file, Buffer.from(pkg.bytes), null);
      requireGrant(result.status === 'saved', 'destination-exists');
      return { name: basename(file), bytes: result.bytes, hash: result.hash };
    },
  };
}
