import { LocatedError } from '../../diagnostics/issue';
import { EditorError, msg, type Message } from '../../i18n';
import { logicalPath, readLocation } from '../../diagnostics/location';
import { ProjectError, ProjectionConflict } from '../../kernel/types';

function projectMessage(error: ProjectError):Message {
  if(error instanceof ProjectionConflict)return msg('errors.conflict');
  switch (error.code) {
    case 'conflict': case 'root-replaced': case 'lock-replaced':
    case 'transaction-pending': return msg('errors.conflict');
    case 'nonempty-root': return msg('errors.folderExists');
    case 'unsafe-root': case 'unsafe-entry': return msg('errors.links');
    case 'unsupported-format': case 'unsupported-platform': return msg('errors.projectFormat');
    case 'invalid-json': case 'duplicate-key': return msg('errors.invalidJson');
    case 'denied': return msg('errors.access');
    default: return msg('errors.projectInvalid');
  }
}

const privateValue = /(?:[a-z]:[\\/]|\\\\|file:\/\/|(?:^|[\s'"])\x2f[^/\s]+\/|(?:authorization|cookie|password|api[_ -]?key|secret|token)\s*[:=]|\bbearer\s+|\bsk-[a-z\d_-]{12,})/i;

// Preserve short provider status identifiers for support and log filtering.
// Never forward an arbitrary exception message, URL, credential or stack.
function status(error:unknown):string {
  if (!(error instanceof Error)) return '';
  const code = 'code' in error && typeof error.code === 'string' ? error.code : error.message;
  return code.length <= 96 && /^(?:E[A-Z0-9]{1,32}|[A-Z][A-Z0-9]{0,23}(?:_[A-Z][A-Z0-9]{0,23}){1,10})$/.test(code) &&
    !/(?:KEY|TOKEN|SECRET|PASSWORD|COOKIE|AUTH|BEARER)/.test(code) ? code : '';
}

function systemMessage(code:string):Message {
  switch (code) {
    case 'ENOENT': case 'ENOTDIR': return msg('errors.pathMissing');
    case 'EEXIST': return msg('errors.nameTaken');
    case 'EPERM': case 'EACCES': case 'EBUSY': return msg('errors.access');
    default: return code ? msg('errors.operationCode',{reason:code}) : msg('errors.failed');
  }
}

// Domain failures can wrap a message from a host or external provider. Do not
// forward native filenames, error stacks or workspace mount roots to the page.
function publicDetail(detail:Message):Message {
  if (!detail.params) return { key:detail.key };
  const params: NonNullable<Message['params']> = {};
  for (const [key,value] of Object.entries(detail.params)) {
    if (Array.isArray(value)) params[key] = value.map(publicDetail);
    else if (typeof value === 'object') params[key] = publicDetail(value);
    else if (typeof value === 'string' && privateValue.test(value))
      params[key] = '…';
    else params[key] = value;
  }
  return {key:detail.key, params};
}

export function publicFailure(channel:string, resource:()=>unknown, error:unknown):Message {
  const systemCode = error instanceof EditorError ? '' : status(error);
  const detail = error instanceof EditorError ? publicDetail(error.detail)
    : error instanceof ProjectError ? projectMessage(error) : systemMessage(systemCode);
  // Never read failed validation input. It may have been rejected for its
  // descriptors before the handler was entered.
  if (detail.key === 'errors.invalidRequest') return detail;
  const file = resource();
  const issue=error instanceof LocatedError ? error.issue : undefined;
  const path = issue?.path ?? (logicalPath(file) ? file : error instanceof ProjectError ? error.path :
    detail.key === 'errors.file' && !(error instanceof LocatedError) ? detail.params?.path : undefined);
  const code = issue?.code ?? (error instanceof ProjectError ? error.code : systemCode || detail.key);
  const location = readLocation({channel,code,path,field:issue?.field,line:issue?.line,column:issue?.column});
  return {...detail,location};
}
