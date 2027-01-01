import { display, msg, type Message, type Text } from '../../electron/i18n';
import type { PackCheck, PackIssue } from '../../electron/platforms/bedrock/compatibility/report';
import { logicalPath, readLocation } from '../../electron/diagnostics/location';
import type { LogEntry } from './consoleMessages';
import type { useDocuments } from './documents';
import { sourceAction } from './previewDiagnostics';

type Documents = ReturnType<typeof useDocuments>;
type Accessible = (path:string) => boolean;

// An outer errors.file carries the draft's resource. Its inner reason may
// instead refer to a JSON property and must never become a filename.
function origin(message:Text, depth=0):ReturnType<typeof readLocation> {
  if (typeof message === 'string' || depth > 8) return;
  const detail = readLocation(message.location);
  if (detail?.path) return detail;
  const reason = message.params?.reason ?? message.params?.detail;
  const nested = reason && typeof reason === 'object' && !Array.isArray(reason) ? origin(reason,depth+1) : undefined;
  if (message.key === 'errors.file' || message.key === 'close.access') {
    const path = message.params?.path;
    if (logicalPath(path)) return {...(detail ?? nested ?? {channel:'editor',code:message.key}),path};
  }
  return nested ?? detail;
}

export function operationLocation(docs:Documents, available:Accessible, message:Text):
  Pick<LogEntry,'source'|'path'|'location'|'action'> {
  const at = origin(message);
  if (!at) return {};
  const { channel, code, path, field, line, column = 1 } = at;
  const location = line ? line+':'+column : field?.map(k=>String(k)).join('.');
  const source = channel;
  if (!path || !available(path)) return {source,path,location};
  const link = sourceAction(docs,path,field,line ? {line,column} : undefined);
  if (!link) return {source,path,location};
  return {source,path,location,action:{
    ...link,tooltip:[path,location,code].filter(Boolean).join(' / '),
    // History can outlive a rename or deletion. Recheck membership on click.
    run:()=>{if (available(path)) return link.run();},
  }};
}

export function saveFailures(docs:Documents, available:Accessible, issues:readonly Text[],origin='save'):LogEntry[] {
  const entries = new Map<string,LogEntry>();
  for (const message of issues) {
    const id = JSON.stringify([origin,message]);
    if (!entries.has(id)) entries.set(id,{
      id,message,level:'error',...operationLocation(docs,available,message),
    });
  }
  return [...entries.values()];
}

export function packageFindings(report:PackCheck,available:Accessible,locate:(issue:PackIssue)=>void):LogEntry[] {
  const rows=new Map<string,LogEntry>();
  for(const issue of report.issues){
    const {code,field,line,column=1,level='warning'}=issue;
    const path=logicalPath(issue.path)?issue.path:undefined;
    const location=line?line+':'+column:field.length?field.join('.'):undefined;
    const source=report.target+' / '+code;
    const id=JSON.stringify(['publish',report.target,path,level,code,field,line,column,issue.message]);
    const row:LogEntry={id,source,path,level,location,
      message:path?msg('errors.file',{path,reason:issue.message}):issue.message};
    if(path&&available(path)&&/\.(jsonc?|[cm]?js|ts|mcfunction|mcstructure)$/i.test(path)){
      row.action={icon:'arrowUpRight',label:msg('workbench.goTo'),primary:true,
        tooltip:[path,location,field.join('.'),source].filter(Boolean).join(' / '),
        run:()=>{if(available(path))locate(issue);}};
    }
    rows.set(id,row);
  }
  if(!rows.size&&report.errors){
    const id=JSON.stringify(['publish',report.target,report.errors]);
    rows.set(id,{id,level:'error',source:report.target,message:msg('native.checkBlocked',{count:report.errors})});
  }
  return [...rows.values()];
}

// Preserve typed JSON addresses and raw localization arguments. Transport
// channels and the order of named arguments do not distinguish a cause.
function argumentsOf(value: Text | number | Message[], nested = false): unknown {
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(item => argumentsOf(item, true));
  const args = value.params ?? {};
  const at = nested && readLocation(value.location);
  return [value.key, at && [at.code, at.path, at.field], Object.keys(args).sort().map(k => [k, argumentsOf(args[k], true)])];
}

export function mergeOperations(existing: readonly LogEntry[], actions: readonly LogEntry[]) {
  const result = [...existing];
  if (!actions.length) return result;
  // Only compare the paths touched by this operation. Streaming output and
  // unrelated publication findings never need recursive message comparisons.
  const paths = new Set(actions.map(row => row.path));
  const known = new Map<string, number[]>();
  function add(row: LogEntry, index: number) {
    const at = origin(row.message);
    const id = JSON.stringify([row.level, row.path, at?.code, at?.field ?? row.location, argumentsOf(row.message)]);
    const matches = known.get(id) ?? [];
    if (index === -1) {
      for (const i of matches) {
        const prior = result[i], position = origin(prior.message);
        if (at?.line && position?.line && row.location !== prior.location) continue;
        if (row.action && (!prior.action || at?.line && !position?.line)) result[i] = row;
        return;
      }
      index = result.push(row) - 1;
    }
    matches.push(index);
    known.set(id, matches);
  }
  existing.forEach((row, i) => { if (paths.has(row.path)) add(row, i); });
  for (const row of actions) add(row, -1);
  return result;
}

interface BoardProblem { path: string; message?: Text; dirty: boolean }

// The catalog summarizes saved bytes. An open table can supply a newer
// finding with an exact address. Keep unrelated diagnostics and Monaco
// markers in the model, filtering only redundant rows in this snapshot.
export function independentReports(boards: readonly BoardProblem[], rows: readonly LogEntry[]) {
  if (!boards.length) return rows;
  const byPath = new Map(boards.map(issue => [issue.path, issue]));
  return rows.filter(row => {
    if (row.marker) {
      const m = row.marker;
      const message = byPath.get(m.path)?.message;
      if (!message || typeof message === 'string' || m.source !== 'Bedrock' || m.severity !== 8 ||
          (typeof m.code === 'object' ? m.code.value : m.code) !== 'trade' ||
          message.location?.line !== m.startLineNumber || message.location.column !== m.startColumn) return true;
      return m.message !== display(message, 'en-US') && m.message !== display(message, 'zh-CN');
    }
    const { message } = row;
    if (row.action || row.source || row.level !== 'warning' || typeof message === 'string' ||
        message.key !== 'errors.file' || message.location) return true;
    const { path, reason } = message.params ?? {};
    const board = typeof path === 'string' && byPath.get(path);
    if (!board || typeof reason !== 'object' || Array.isArray(reason) || reason.location ||
        !['errors.duplicateJson', 'errors.invalidJson', 'loot.invalid', 'trade.structureError', 'trade.unsupported'].includes(reason.key))
      return true;
    return !board.dirty && JSON.stringify(argumentsOf(board.message ?? '')) !== JSON.stringify(argumentsOf(reason));
  });
}
