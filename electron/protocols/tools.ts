import { check, codeOf, noSecrets, object, record, safeResult, type Dict } from '../agent/core/data';
import { choice, int, shape, str, validate, type Shape } from '../agent/core/schema';
import {itemTargets} from '../application/itemTargets';
import { projectPath } from '../agent/content';
import type { ProjectConnection } from '../application/capabilities';
import { EditorError } from '../i18n';
import { ProjectError } from '../kernel';
import type { Request, TargetId } from '../runtime/protocol';

interface Capability {
  description: string;
  inputSchema: Shape;
  call(connection: ProjectConnection, input: Dict, signal: AbortSignal): Promise<unknown> | unknown;
  permission?: 'write' | 'export' | 'runtime';
}

export function visible(path: string): boolean {
  try { noSecrets(path); return projectPath(path); }
  catch { return false; }
}

function text(input: Dict, key: string): string {
  const value = input[key];
  check(typeof value === 'string', 'bad_args');
  return value;
}
const number = (value: unknown) => typeof value === 'number' ? value : 0;
const target = (value: unknown): value is TargetId => typeof value === 'string' && /^[a-z0-9.-]+:.{1,220}$/.test(value);

function runtimeRequest(input: Dict): Request {
  const type = input.action;
  if (type === 'current' || type === 'inspect') return { type };
  if (type === 'cancel' || type === 'exit' || type === 'stop' || type === 'stopLogs')
    return { type, run: text(input, 'run') };
  check(target(input.target), 'bad_args');
  if (type === 'select') return { type, target: input.target };
  if (type === 'configure') return { type, target: input.target, version: text(input, 'version'),
    settings: { world: text(input, 'world'), method: text(input, 'method'),
      stopPolicy: input.stopPolicy === 'listen' ? 'listen' : 'game', dependencies: [] } };
  check(type === 'build' || type === 'run' || type === 'deploy', 'bad_args');
  return { type, target: input.target, inputs: [] };
}

const path = str(260, 'Logical document path from resource_list.');
const commands: Record<string, Capability> = {
  project_status: {
    description: 'Get project identity, active profile, revision and history state.',
    inputSchema: shape(), call: c => c.status(),
  },
  resource_list: {
    description: 'List up to 80 logical files in the authorized saved projection.',
    inputSchema: shape({ offset: int(0,30000) }, []), call: (c,input) => c.list(number(input.offset)),
  },
  document_read: {
    description: 'Read saved text and its exact SHA-256 baseline.',
    inputSchema: shape({ path }), call: (c,input) => c.read(text(input,'path')),
  },
  resource_references: {
    description: 'Find static users and counts of unresolved references.',
    inputSchema: shape({ path }), call: (c,input) => c.references(text(input,'path')),
  },
  project_validate: {
    description: 'Validate saved content across the project defaults or one explicit target.',
    inputSchema: shape({target:choice(...itemTargets)},[]), call: (c,input) => c.validate(input.target as string|undefined),
  },
  project_build: {
    description: 'Generate and verify outputs, returning cache counts without deployment.',
    inputSchema: shape({ profile: str(120), fresh: {type:'boolean'} }, []),
    call: (c,input) => c.build(typeof input.profile === 'string' ? input.profile : undefined, input.fresh === true),
  },
  project_select: {
    description: 'Select an existing supported profile for this session only.',
    inputSchema: shape({ profile: str(120) }), call: (c,input) => c.select(text(input,'profile')),
  },
  project_refresh: {
    description: 'Reload external source changes and invalidate stale history.',
    inputSchema: shape(), call: c => c.history('refresh'),
  },
  project_events: {
    description: 'Read the next bounded page of project transaction or runtime events.',
    inputSchema: shape({ after: int(0, Number.MAX_SAFE_INTEGER) }, []),
    call: (c,input) => c.events(number(input.after)),
  },
  document_review: {
    permission:'write', description: 'Preview an authorized JS, TS or MCFunction replacement. Use the returned one-use token for commit.',
    inputSchema: shape({ path, hash:str(64), text:{ type:'string', maxLength:120000 } }),
    call: (c,input) => c.review(text(input,'path'),text(input,'hash'),text(input,'text')),
  },
  document_commit: {
    permission:'write', description:'Commit exactly one previously reviewed change if the project and file are still current.',
    inputSchema: shape({token:str(36)}), call: (c,input,signal) => c.commit(text(input,'token'),signal),
  },
  project_undo: {
    permission:'write', description:'Undo the last transaction in this connection.',
    inputSchema: shape(), call: c => c.history('undo'),
  },
  project_redo: {
    permission:'write', description:'Redo a transaction previously undone by this connection.',
    inputSchema: shape(), call: c => c.history('redo'),
  },
  project_export: {
    permission:'export', description:'Publish to the single destination authorized at startup. Existing files are never replaced.',
    inputSchema: shape({target:choice(...itemTargets)},[]), call: (c,input) => c.export(input.target as string|undefined),
  },
  runtime_control: {
    permission:'runtime', description:'Inspect, configure, run or control the authorized game session. Action profile chooses a run profile, or Automatic when omitted.',
    inputSchema: shape({
      action:choice('inspect','current','configure','select','profile','build','deploy','run','cancel','stopLogs','stop','exit'),
      profile:str(120),
      target:str(256), run:str(36), version:str(64), world:str(64),
      method:choice('load','connect','manual'), stopPolicy:choice('listen','game'),
    }, ['action']),
    call: (c,input) => {
      if (input.action === 'profile') {
        check(Object.keys(input).every(key=>key==='action'||key==='profile'),'bad_args');
        return c.selectRuntime(typeof input.profile === 'string' ? input.profile : undefined);
      }
      check(input.profile===undefined,'bad_args');
      return c.runtime(runtimeRequest(input));
    },
  },
};

export function operations(connection: ProjectConnection, remote: boolean) {
  const allowed = new Map(Object.entries(commands).filter(([,tool]) => !tool.permission ||
    (tool.permission === 'write' && connection.writable) || (tool.permission === 'export' && !remote && connection.exportEnabled) ||
    (tool.permission === 'runtime' && connection.runtimeEnabled && !remote)));
  return {
    list: () => [...allowed].map(([name,{ description,inputSchema }]) => ({ name,description,inputSchema })),
    has: (name: string) => allowed.has(name),
    async call(name: string, input: unknown, signal = new AbortController().signal): Promise<Dict> {
      const tool = allowed.get(name);
      check(tool,'not_offered');
      check(object(input),'bad_args');
      if (name==='document_review' && typeof input.text === 'string') {
        check(typeof input.path==='string'&&/\.(?:[jt]s|mcfunction)$/i.test(input.path),'wrong_resource');
        check(input.text.length <= 120000,'too_large');
        validate(tool.inputSchema,{...input,text:input.text.replace(/\r\n/g,'\n')});
        if (remote) noSecrets(input.text);
      } else validate(tool.inputSchema,input);
      signal.throwIfAborted();
      const value = await tool.call(connection,input,signal);
      const output = record(JSON.stringify(value),remote ? 98_304 : 8 * 1024 * 1024);
      // Permit Windows line endings in exact document bytes. A standalone
      // carriage return and all other unsafe controls still fail inspection.
      if (remote) safeResult(name === 'document_read' && typeof output.text === 'string'
        ? { ...output,text:output.text.replace(/\r\n/g,'\n') } : output,98_304);
      return output;
    },
  };
}

export function problem(error: unknown) {
  if (error instanceof ProjectError) return error.code;
  if (error instanceof EditorError) return error.detail.key;
  return codeOf(error);
}
