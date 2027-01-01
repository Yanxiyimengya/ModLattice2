import { onScopeDispose, shallowReactive, shallowRef, triggerRef } from 'vue';
import { display, msg, type Key, type Text } from '../../electron/i18n';
import { findingKey } from '../../electron/platforms/bedrock/compatibility/finding';
import type { EditorMarker } from './language';
import type { LogRecord as RuntimeRecord, RunState, SessionLog } from '../../electron/runtime/protocol';
import type { Document } from './documents';

interface LogRecord {
  order: number;
  event?: RuntimeRecord;
  time?: string;
  raw: Text;
}

export interface LogEntry {
  id: string;
  marker?: Problem;
  // Literal resource under a language-service marker, independent of locale.
  referenceRange?: import('monaco-editor').IRange;
  game?: { run: string; target: string; stream: boolean; verbose?: boolean; file?: string; severity?: string };
  source?: string;
  path?: string;
  records?: LogRecord[];
  level: 'info' | 'warning' | 'error';
  message: Text;
  location?: string;
  action?: {
    icon: 'reset' | 'arrowUpRight';
    tooltip: Text;
    label: Text;
    primary?: boolean;
    disabled?: boolean;
    run: () => void;
  };
}

// Notifications can report successful actions, unmet prerequisites or failures.
// Classify the original keys, never the localized text or the "errors." prefix
// (the catalog also uses that namespace for warnings).
const confirmations = new Set<Key>(['workbench.copied', 'particlePreview.copied', 'studio.linked', 'studio.unlinked',
  'studio.written', 'assets.reimported', 'assets.restored', 'assets.animationSaved', 'ac.bound']);
const warnings = new Set<Key>(['workbench.busy', 'workbench.languages', 'documents.changed',
  'documents.saving', 'documents.number', 'studio.tableDraft', 'studio.dropModel', 'studio.dropTexture',
  'studio.extendedIcon', 'studio.saveItem', 'studio.importTexture', 'studio.bindIcon', 'studio.saveAtlas',
  'studio.saveModels', 'studio.reselect', 'studio.world', 'studio.saveAsset', 'studio.dropScript', 'studio.noResources']);

export function notificationLevel(message: Text): LogEntry['level'] {
  if (typeof message === 'string') return 'error';
  if (confirmations.has(message.key)) return 'info';
  return warnings.has(message.key) ? 'warning' : 'error';
}

// One index per run. The two panels reference the same group, including its
// append-only records. A new run keeps old output but cannot update its groups.
export function useOutput() {
  const rows = shallowRef<LogEntry[]>([]);
  const issues = shallowRef<LogEntry[]>([]);
  const groups = new Map<string, LogEntry>();
  let sequence = 0;

  // Publish new groups at most once per frame, even across separate IPC
  // callbacks. Existing rows update their own reactive counts directly.
  let frame = 0;
  function publish() {
    frame = 0;
    triggerRef(rows);
    triggerRef(issues);
  }
  onScopeDispose(() => cancelAnimationFrame(frame));

  function append(entry: Omit<LogEntry, 'id' | 'records'>, line?: RuntimeRecord, context?: string) {
    const { game, level, message, source, path, location } = entry;
    const link = line?.link;
    const key = JSON.stringify([game?.run, game?.stream, game?.file, source, line?.level ?? level, game?.severity,
      message, path ?? context, location, link?.evidence, link?.hash]);
    const now = line ? undefined : new Date();
    const record = { order: ++sequence, event: line, raw: line && 'raw' in line ? line.raw : message,
      time: now ? now.toTimeString().slice(0, 8) + '.' + String(now.getMilliseconds()).padStart(3, '0') : line?.time };
    const existing = groups.get(key);
    if (existing) {
      existing.records!.push(record);
      return;
    }
    const row: LogEntry = { ...entry, id: 'log-' + sequence, records: shallowReactive([record]) };
    groups.set(key, row);
    rows.value.push(row);
    if (link && (level === 'error' || level === 'warning')) issues.value.push(row);
    frame ||= requestAnimationFrame(publish);
  }

  function log(message: Text, level: LogEntry['level'] = 'info', resource?: string) {
    const path = typeof message === 'object' && message.params?.path;
    // The active document scopes generic notifications, but is not evidence
    // that it caused an error (e.g. an unrelated failed drag and drop).
    append({ level, message, path: typeof path === 'string' ? path : undefined }, undefined, resource);
  }
  function beginRun() {
    groups.clear();
    issues.value = [];
  }
  function clearLogs() {
    beginRun();
    rows.value = [];
  }
  return { rows, issues, log, append, beginRun, clearLogs };
}

// Export the whole run, independent of filters, selection and collapsed repeats.
// Source records keep their wire text, including multiline stack traces.
export function sessionLog(rows: readonly LogEntry[], run: RunState): SessionLog {
  const entries = rows.filter(row => row.game?.run === run.id).flatMap(row => row.records ?? []);
  entries.sort((a, b) => a.order - b.order);
  return { run: run.id, target: run.target, started: run.started, lines: entries.flatMap(e => e.event ? [e.event] : []) };
}

// A revalidation replaces its snapshot. Only duplicates *within* the snapshot
// are occurrences. Attaching a repair or navigation action is not a new event.
function insert(entries: Map<string, LogEntry>, row: LogEntry, order: number) {
  const existing = entries.get(row.id);
  if (existing) {
    existing.records!.push({ order, raw: row.message });
    return existing;
  }
  row.records = [{ order, raw: row.message }];
  entries.set(row.id, row);
  return row;
}

export function resourceProblems(kind: 'block' | 'particle' | 'controller' | 'entity' | 'animation', path: string | undefined, rows: LogEntry[]) {
  const entries = new Map<string, LogEntry>();
  rows.forEach((row, i) => {
    const file = row.path ?? path;
    const id = JSON.stringify([kind, file, row.level, row.location, row.message]);
    insert(entries, { ...row, id, path:file }, i);
  });
  return [...entries.values()];
}

type Problem = EditorMarker & { path: string };
interface Diagnostics {
  markers: Problem[];
  doc?: Document;
  catalog: Text[];
  issues?: Text[];
  errors: { source: string; message?: Text; path?: string }[];
  missing: string[];
  busy: boolean;
  restore: (path: string) => void;
  jump: (marker: Problem) => void;
}

export function problemRows({ doc, catalog, issues, errors, missing, busy, restore, jump, markers }: Diagnostics) {
  const entries = new Map<string, LogEntry>();
  const originals = new Set(missing);
  let order = 0;
  function add(message: Text, level: LogEntry['level'], path?: string, origin = 'catalog', attach = false) {
    const id = JSON.stringify([origin, path, level, message]);
    if (attach && entries.has(id)) return entries.get(id)!;
    return insert(entries, { id, level, message, path }, order++);
  }
  // The catalog only has the first saved failure for a file. Prefer live
  // component diagnostics with source ranges, including repeated group keys.
  const positioned=(path:string,reason:Text)=>markers.some(m=>m.path===path&&m.source==='Bedrock'&&m.severity===8&&
    (typeof m.code==='object'?m.code.value:m.code)==='component-version'&&
    (m.message===display(reason)||m.message===display(reason,'en-US')));
  // A saved summary has no jump action. Only a single matching native
  // range can replace it. Distinct occurrences remain independently visible.
  const located = new Map<string, string | null>();
  for (const m of markers) {
    if (m.source !== 'Bedrock' || m.severity !== 4 || !m.finding) continue;
    const code = typeof m.code === 'object' ? m.code.value : m.code;
    if (!code || m.startLineNumber < 1 || m.startColumn < 1) continue;
    const key = JSON.stringify([m.path,code,m.finding]);
    const range = JSON.stringify([m.startLineNumber,m.startColumn,m.endLineNumber,m.endColumn]);
    const prior = located.get(key);
    located.set(key,prior === undefined || prior === range ? range : null);
  }
  for (const warning of catalog) {
    const params=typeof warning==='object'&&warning.key==='errors.file'?warning.params:undefined;
    const reason=params?.reason,path=params?.path;
    const location=typeof warning==='object'?warning.location:undefined;
    if (typeof path==='string' && typeof reason==='object' && !Array.isArray(reason) &&
        location?.channel==='catalog' && location.path===path && location.field?.length &&
        located.get(JSON.stringify([path,location.code,findingKey(location.field,reason)]))) continue;
    if(typeof path==='string'&&typeof reason==='object'&&!Array.isArray(reason)&&
        (reason.key==='mob.invalidSwim'||reason.key==='mob.noComponent'||reason.key==='components.summary')){
      if(doc?.path===path&&doc.dirty)continue;
      if(positioned(path,reason))continue;
      if(doc?.path===path&&issues?.some(item=>display(item)===display(reason)))continue;
      add(warning,'error',path);
    }else add(warning,'warning');
  }
  for (const issue of issues ?? []) {
    if(doc?.path&&positioned(doc.path,issue))continue;
    add(issue, 'warning', doc?.path, 'item');
  }
  for (const error of errors) if (error.message) add(error.message, 'error', error.path, error.source);
  for (const path of originals) {
    const row = add(msg('errors.missingAsset', { path }), 'warning', undefined, 'catalog', true);
    row.action = { icon: 'reset', tooltip: msg('workbench.restoreOriginal'), label: msg('workbench.restore', { path }),
      disabled: busy, run: () => restore(path) };
  }
  const atlas = new Map(catalog.flatMap(m => typeof m === 'object' && m.key === 'errors.missingTexture' ?
    [[String(m.params?.file).replace(/\.(png|tga)$/i,''), m] as const] : []));
  const linked = new Map<string, LogEntry>();
  for (const marker of markers) {
    const { path, source, code, startLineNumber, startColumn, endLineNumber, endColumn, severity, message } = marker;
    const value = typeof code === 'object' ? code.value : code;
    const id = JSON.stringify([path, source, value,
      startLineNumber, startColumn, endLineNumber, endColumn, severity, message, ...(marker.finding?[marker.finding]:[])]);
    const key = value?.startsWith('atlas:') && path.endsWith('textures/item_texture.json')
      ? path.slice(0,-'textures/item_texture.json'.length) + value.slice(6).replace(/\.(png|tga)$/i,'') : '';
    const duplicate = source === 'Bedrock' && severity === 4 && atlas.get(key);
    const warning = duplicate ? add(duplicate, 'warning', undefined, 'catalog', true) : undefined;
    const previous = linked.get(id);
    if (previous) {
      previous.records!.push({ order: order++, raw: previous.message });
      continue;
    }
    const row = warning && !warning.action ? warning : insert(entries, {
      id, level: severity === 8 ? 'error' : severity === 4 ? 'warning' : 'info',
      message: [source, value && !key ? value : '', '/', path, '/', message].filter(Boolean).join(' '),
    }, order++);
    linked.set(id, row);
    row.source = source;
    row.marker = marker;
    row.path = path;
    if (source==='Bedrock' && (value==='resource' || value?.startsWith('atlas:'))) row.referenceRange=marker;
    row.location = startLineNumber + ':' + startColumn;
    row.action = { icon: 'arrowUpRight', label: msg('workbench.goTo'), tooltip: path + ' / ' + row.location,
      primary: true, run: () => jump(marker) };
  }
  return [...entries.values()];
}
