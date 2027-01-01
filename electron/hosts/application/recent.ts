import { readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { RecentOperations, ProjectInfo } from '../../application/contracts';
import { recentId, type PathStyle } from './historyPath';
import { failure } from '../../i18n';

type Recent={path:string;lastUsed?:unknown;favorite?:unknown};
type Operations=RecentOperations;
interface Access {
  approved:Set<string>;
  inspect:(root:string)=>Promise<ProjectInfo>;
  current:()=>string|undefined;
  serialized<T>(operation:()=>Promise<T>):Promise<T>;
}

export function recentProjects(userData:string,access:Access,style:PathStyle=process.platform==='win32'?'windows':'posix') {
  const {approved,serialized}=access;
  const historyKey=(folder:string)=>recentId(folder,style);
  const history = path.join(userData, 'recent-projects.json');
  let recent: Recent[] = [];
  // Availability belongs to this inspection only, never to recent-projects.json.
  const invalid = new WeakSet<Recent>();
  const loaded = readFile(history, 'utf8').then(data => {
    const entries:unknown = JSON.parse(data);
    if (!Array.isArray(entries)) return;
    recent = entries.filter((item:unknown):item is Recent=>!!item&&typeof item==='object'&&'path' in item&&
      typeof item.path==='string'&&path.isAbsolute(item.path));
    for (const entry of recent) approved.add(entry.path);
  }).catch(() => {});

  async function persist(next: Recent[]) {
    const temp = history + '.tmp';
    await writeFile(temp, JSON.stringify(next, null, 2), 'utf8');
    await rename(temp, history);
    recent = next;
  }
  async function rememberProject(info:ProjectInfo, convertedFrom?:string) {
    const now = new Date();
    const key = historyKey(info.path);
    const matches = (item: Recent) => historyKey(item.path) === key || item.path === convertedFrom;
    const entry = {
      path: info.path, favorite: recent.some(item => matches(item) && item.favorite === true),
      lastUsed: new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, -1),
    };
    await persist([entry, ...recent.filter(item => !matches(item))]);
    approved.add(info.path);
    return entry;
  }

  const api:Operations={
    async recentProjects() {
      await loaded;
      // A damaged timestamp or favorite flag must not prevent removing a known directory.
      return Promise.all(recent.map(async item => {
        const info = await access.inspect(item.path);
        if (info.metadataError) invalid.add(item);
        else invalid.delete(item);
        return {
          ...info, lastUsed: typeof item.lastUsed === 'string' ? item.lastUsed : '',
          favorite: item.favorite === true,
        };
      }));
    },
    changeRecent: (folder, action) => serialized(async () => {
      await loaded;
      const item = recent.find(r => r.path === folder);
      if (!item || !['favorite', 'unfavorite'].includes(action)) throw failure('recent.unavailable');
      if (invalid.has(item)) throw failure('recent.invalid');
      await persist(recent.map(r => r === item ? { ...r, favorite: action === 'favorite' } : r));
    }),
    removeRecent: paths => serialized(async () => {
      await loaded;
      const known = new Set(recent.map(item => item.path));
      if (!Array.isArray(paths) || !paths.length || !paths.every(folder => known.has(folder))) {
        throw failure('recent.unavailable');
      }
      // Match the launcher's directory identity without inspecting or touching the projects.
      const ids = new Set(paths.map(historyKey));
      const next = recent.filter(item => !ids.has(historyKey(item.path)));
      try {
        await persist(next);
      } catch {
        throw failure('recent.saveFailed');
      }
      for (const folder of known) {
        if (ids.has(historyKey(folder)) && access.current() !== folder) approved.delete(folder);
      }
    }),
  };
  const isRecent=(folder:string)=>recent.some(item=>item.path===folder);
  return {api,rememberProject,loaded,isRecent};
}
