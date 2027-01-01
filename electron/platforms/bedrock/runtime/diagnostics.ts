import path from 'node:path';
import { findNodeAtLocation, parseTree, type Node } from 'jsonc-parser';
import type { Pack } from './packs';
import type { GameLine, SourceLink } from './types';

const normalized = (value: string) => value.replaceAll('\\', '/').toLowerCase();
const text = (pack: Pack, key: string) => new TextDecoder().decode(pack.files[key]);
const unique = <T>(rows: T[]) => rows.length === 1 ? rows[0] : undefined;
function position(source: string, offset: number) {
  const start = source.slice(0, offset).split(/\r\n|\r|\n/);
  return { line: start.length, column: start.at(-1)!.length + 1 };
}
function keyNode(node?: Node) {
  return node?.parent?.type === 'property' ? node.parent.children?.[0] : node;
}

interface Match { pack: Pack; key: string; absolute: boolean }
export function diagnosticAdapter(packs: Pack[]) {
  const identifiers = new Map<string, SourceLink[]>();
  const biomeTargets = new Map<string, SourceLink[]>();
  const clients = new Map<string, SourceLink[]>();
  const files = new Map<string, Match[]>();
  const discovered = new Map<string, Map<string, string>>();
  const add = (name: string, match: Match) => {
    const key = normalized(name);
    files.set(key, [...(files.get(key) ?? []), match]);
  };
  for (const pack of packs) {
    for (const key of Object.keys(pack.files)) {
      add(key, { pack, key, absolute: false });
      if (key.startsWith('scripts/') && key.endsWith('.js')) add(key.slice(8), { pack, key, absolute: false });
      add(path.join(pack.directory, key), { pack, key, absolute: true });
      add(path.basename(pack.directory) + '/' + key, { pack, key, absolute: true });
      const src = pack.source.get(key);
      if (!src || !/^(?:items|blocks|entities|entity|recipes|attachables|particles|biomes|fogs)\/.*\.json$/i.test(key)) continue;
      const source = text(pack, key);
      const root = parseTree(source);
      for (const prop of root?.children ?? []) {
        const def = prop.children?.[1];
        const name = prop.children?.[0].value;
        if (!def || !(String(name).startsWith('minecraft:') || name === 'particle_effect')) continue;
        const id = findNodeAtLocation(def, ['description', 'identifier']);
        if (typeof id?.value !== 'string' || !/^[\w.-]+:[\w./-]+$/.test(id.value) || id.value.startsWith('minecraft:')) continue;
        if (name === 'minecraft:biome') {
          const rows = findNodeAtLocation(def, ['components', 'minecraft:replace_biomes', 'replacements']);
          rows?.children?.forEach((row, i) => findNodeAtLocation(row, ['targets'])?.children?.forEach((node, j) => {
            if (typeof node.value !== 'string') return;
            const link = { ...src, ...position(source, node.offset), evidence: 'component' as const };
            for (const key of [node.value, i + '/' + j + '/' + node.value])
              biomeTargets.set(key, [...biomeTargets.get(key) ?? [], link]);
          }));
        }
        if (name === 'minecraft:client_biome') clients.set(id.value, [...clients.get(id.value) ?? [],
          { ...src, ...position(source, id.offset), evidence: 'identifier' }]);
        const rows = identifiers.get(id.value) ?? [];
        rows.push({ ...src, ...position(source, id.offset), evidence: 'identifier' });
        identifiers.set(id.value, rows);
      }
    }
  }

  function identify(line: GameLine) {
    const { message } = line;
    const plugin = /^Plugin Discovered \[(.*?)\] PackId \[([\da-f-]+)_([\d.]+)\] ModuleId \[([\da-f-]+)\]/i.exec(message);
    if (plugin && line.raw.includes('[Scripting]')) {
      const [, label, uuid, version, module] = plugin;
      const pack = packs.find(p => p.uuid === uuid.toLowerCase() && p.version.join('.') === version
        && p.scripts.includes(module.toLowerCase()));
      // A later world can load another pack with the same display name.
      const seen = discovered.get(line.file) ?? new Map<string,string>();
      seen.set(label, pack?.uuid ?? '');
      discovered.set(line.file, seen);
      if (pack) line.discovered = pack.name + ' ' + version;
    }
    if (line.level !== 'warning' && line.level !== 'error') return;
    const first = message.split('\n', 1)[0];
    // Registry messages can omit both file and pack. Resolve only unique
    // matches, preserving the distinction between fog, client and BP IDs.
    const absent = /^minecraft:replace_biomes \| No biome found with name: '([^']+)'$/.exec(first);
    if (absent) return unique(biomeTargets.get(absent[1]) ?? []);
    const target = /minecraft:replace_biomes -> replacements\[(\d+)\] -> targets\[(\d+)\]:\s+Missing referenced asset (\S+)/.exec(first);
    if (target) return unique(biomeTargets.get(target.slice(1).join('/')) ?? []);
    const client = /^Loaded client biome but no biome with that name exists: (\S+)/.exec(first);
    if (client) return unique(clients.get(client[1]) ?? []);
    const parts = first.split('|').map(s => s.trim());
    const i = parts.findIndex(s => /\.(?:json|js|mcfunction|lang|png|tga|material)$/i.test(s));
    const script = line.raw.includes('[Scripting]');
    const wrapper = script && /^(?:Plugin )?\[([^\]]+)\]/i.exec(message);
    const frame = script && /(?:\(|\bat\s+)([^()\r\n<>|?*]{1,512}\.js):(\d+)(?::(\d+))?(?=\)|\]|\s|$)/i.exec(message);
    const name = i >= 0 ? parts[i] : frame ? frame[1].trim() : '';
    const hint = i > 0 ? parts[i - 1] : wrapper ? wrapper[1] : '';
    const matches = files.get(normalized(name).replace(/^\.\//, '')) ?? [];
    const candidates = matches.filter(({ pack, absolute }) => {
      if (!hint) return absolute;
      if (script && !absolute) {
        const seen = discovered.get(line.file);
        return seen?.get(hint) === pack.uuid ||
          (hint.endsWith(' - ' + pack.version.join('.')) && seen?.get(hint.slice(0, hint.lastIndexOf(' - '))) === pack.uuid);
      }
      return [pack.uuid, path.basename(pack.directory), pack.name, pack.name + ' - ' + pack.version.join('.')].includes(hint);
    });
    const found = unique(candidates);
    if (found) {
      const { pack, key } = found;
      const src = pack.source.get(key);
      if (!src) return;
      const base: SourceLink = { ...src, evidence: 'file' };
      if (frame && src.path.endsWith('.js')) {
        const n = Number(frame[2]);
        const col = frame[3] ? Number(frame[3]) : undefined;
        const lines = text(pack, key).split(/\r\n|\r|\n/);
        if (n > 0 && n <= lines.length && (col === undefined || (col > 0 && col <= lines[n - 1].length + 1))) {
          return { ...base, line: n, column: col, evidence: 'frame' as const };
        }
      }
      if (key.endsWith('.json') && i >= 0 && key !== 'manifest.json') {
        const source = text(pack, key);
        const root = parseTree(source);
        const fields = parts.slice(i + 1, -1).filter(Boolean);
        const node = root && fields.length ? keyNode(findNodeAtLocation(root, fields)) : undefined;
        if (node) return { ...base, ...position(source, node.offset), evidence: 'component' as const };
      }
      return base;
    }
    if (hint || script || (name && !matches.length) || (!name && parts.length > 1)) return;
    const ids = new Set(message.match(/[\w.-]+:[\w./-]+/g) ?? []);
    const links = [...ids].flatMap(id => identifiers.get(id) ?? []);
    const hit = unique(links);
    if (hit && (!name || matches.some(m => m.pack.source.get(m.key)?.path === hit.path))) return hit;
  }
  return (line: GameLine): GameLine => {
    const result = { ...line };
    result.link = identify(result);
    return result;
  };
}
