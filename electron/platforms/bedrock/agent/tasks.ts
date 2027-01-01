import { check, fail, record, type Dict, type Json } from '../../../agent/core/data';
import type { Permission, TaskInput } from '../../../agent/core/protocol';
import type { Attachment, Mode } from '../../../agent/protocol';
import { modelTask, prepareAttachments } from '../../../agent/tasks';
import type { InputFile } from './contract';
import { resourceKind } from './editor/port';
import { stackPlan } from './editor/tools';
import { readTga } from '../native/tga';
import { readStructure } from '../native/structure';
import { packageCommand, packageFileName, textTypes } from './content';

function nativeFile(name:string,nativeData:string):Extract<InputFile,{nativeData:string}> {
  const max=8*1024*1024;
  check(typeof nativeData==='string' && (/\.(mcstructure|tga)$/i.test(name)||packageFileName.test(name)),'bad_args');
  check(nativeData.length<=Math.ceil(max/3)*4,'too_large');
  const buffer=Buffer.from(nativeData,'base64'),bytes=buffer.length;
  check(bytes>0 && bytes<=max && buffer.toString('base64')===nativeData,'invalid_resource');
  if (packageFileName.test(name)) {
    check(bytes>=22 && buffer.readUInt32LE()===0x04034b50,'invalid_resource');
    return {name,nativeData,kind:'package',size:[],bytes};
  }
  try {
    if (/\.mcstructure$/i.test(name)) {
      const {view}=readStructure(buffer);
      return {name,nativeData,kind:'structure',size:view.size,bytes};
    }
    const {width,height}=readTga(buffer);
    return {name,nativeData,kind:'tga',size:[width,height],bytes};
  } catch {return fail('invalid_resource')}
}

export function prepare(goal: string, attachments: Attachment[], editor?: Json, thumbnail?: string) {
  return prepareAttachments({textTypes,nativeFile}, goal, attachments, editor, thumbnail);
}

// Slash commands are deterministic and never enter a model transport.
export function task(goal: string, mode: Mode, active: string, model: boolean, path?:string,
  permission?: Permission): TaskInput {
  if (model) return modelTask(goal, mode);
  const [cmd, ...args] = goal.trim().split(/\s+/);
  const value = args.join(' ');
  if (packageCommand(goal)) {
    if (cmd==='/package-import') {
      check(permission!=='readOnly','read_only');
      check(permission!==undefined || mode!=='ask','denied');
    }
    const raw=goal.trim().slice(cmd.length).trim();
    return {mode:'direct',goal,tool:cmd.slice(1).replace('-','_'),input:raw?record(raw,16384):{id:1}};
  }
  if (/^\/(?:web-(?:fetch|search)|run-command|compatibility-check|script-(?:api|lsp|check|preview|create|configure)|molang-(?:api|check)|content-(?:preview|create)|subpack-copy(?:-preview)?|translation-(?:preview|edit)|texture-(?:preview|register)|(?:worldgen|block)-(?:preview|edit)|document-(?:preview|edit|save)|resource-(?:delete|move)(?:-preview)?|project-validate)$/.test(cmd)) {
    if (/-(command|fetch|search|edit|save|create|configure|register|delete|move|copy)$/.test(cmd)) {
      check(permission!=='readOnly','read_only');
      check(permission!==undefined || mode!=='ask','denied');
    }
    const raw=goal.trim().slice(cmd.length).trim();
    return {mode:'direct',goal,tool:cmd.slice(1).replaceAll('-','_'),input:raw ? record(raw,16384) : {}};
  }
  // Old callers had no permission selector. Never upgrade their Ask commands.
  if (['/undo-create','/item-edit','/item-save','/item-create','/stack','/peer'].includes(cmd)) {
    check(permission !== 'readOnly','read_only');
    check(permission !== undefined || mode !== 'ask','denied');
  }
  switch (cmd) {
    case '/undo-create':
      check(/^[0-9a-f-]{36}$/.test(value),'bad_args');
      return {mode:'direct',goal,tool:'item_undo_create',input:{}};
    case '/item-preview':
    case '/item-edit':
    case '/item-save':
    case '/item-create': {
      check(cmd==='/item-create' || resourceKind(active)==='item','not_ready');
      const raw=goal.trim().slice(cmd.length).trim();
      check(cmd!=='/item-save' || !raw,'bad_args');
      return {mode:'direct',goal,tool:cmd.slice(1).replace('-','_'),input:raw ? record(raw,16384) : {}};
    }
    case '/workspace':
      return { mode:'direct', goal, tool:'workspace_status', input:value?record(value,16384):{} };
    case '/document':
      return { mode:'direct', goal, tool:'document_inspect', input:value ? {path:value} : {} };
    case '/references':
    case '/dependencies':
      check(value || path,'not_ready');
      return { mode:'direct', goal, tool:'resource_references',
        input:{resource:value || path!,direction:cmd==='/dependencies'?'dependencies':'users'} };
    case '/external-audit':
      check(permission!=='readOnly','read_only');
      return {mode:'direct',goal,tool:'external_audit',input:record(goal.trim().slice(cmd.length).trim(),16384)};
    case '/files':
    case '/read-file':
    case '/diff':
    case '/grep': {
      const tool=cmd==='/files'?'project_files':cmd==='/read-file'?'project_read':cmd==='/diff'?'project_diff':'project_search';
      const raw=goal.trim().slice(cmd.length).trim();
      const input:Dict=raw.startsWith('{')?record(raw,16384):!raw?{}:cmd==='/files'?{include:raw}:cmd==='/grep'?{query:raw,regex:true}:{path:raw};
      return {mode:'direct',goal,tool,input};
    }
    case '/find':
      return { mode:'direct', goal, tool:'project_search', input:{query:value} };
    case '/project':
      return { mode: 'direct', goal, tool: 'project_overview', input: {} };
    case '/search': {
      const raw=goal.trim().slice(cmd.length).trim();
      return {mode:'direct',goal,tool:'index_search',input:raw.startsWith('{')?record(raw,16384):raw?{query:raw}:{}};
    }
    case '/list':
      return {mode:'direct',goal,tool:'resource_list',input:value?{query:value}:{}};
    case '/peer':
      return { mode: 'direct', goal, tool: 'external_item', input: { resource: value } };
  }
  check(active, 'not_ready');
  switch (cmd) {
    case '/read':
      return {
        mode: 'direct',
        goal,
        tool: resourceKind(active) === 'item' ? 'item_read' : 'model_inspect',
        input: { resource: active },
      };
    case '/inspect':
    case '/check':
      return { mode: 'direct', goal, tool: cmd === '/check' ? 'diagnostic_summary' : 'inspector', input: {} };
    case '/preview':
    case '/stack': {
      const size = Number(value);
      check(resourceKind(active) === 'item' && /^\d+$/.test(value) && size >= 1 && size <= 64, 'bad_args');
      if (cmd === '/preview')
        return { mode: 'direct', goal, tool: 'stack_preview', input: { resource: active, size } };
      return {
        mode: 'plan',
        goal,
        directCommand: mode !== 'plan',
        steps: [...stackPlan(active, size), { title: 'diagnostic_summary', tool: 'diagnostic_summary', input: {} }],
        require: [
          { tool: 'stack_verify', afterLastEffect: true, match: { resource: active, stack: size, verified: true } },
          { tool: 'diagnostic_summary', afterLastEffect: true, match: { errors: 0 } },
        ],
      };
    }
    default:
      return fail('bad_args');
  }
}
