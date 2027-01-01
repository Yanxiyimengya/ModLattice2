// An error location is display metadata. Consumers must independently check
// that its logical resource belongs to the current project before navigation.
export interface DiagnosticLocation {
  channel: string;
  code: string;
  path?: string;
  field?: (string | number)[];
  line?: number;
  column?: number;
}

export function logicalPath(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 4096 && !/[\\:\u0000-\u001f]/.test(value) &&
    value.split('/').every(segment => !!segment && segment !== '.' && segment !== '..');
}

const identifier = (v:unknown):v is string => typeof v === 'string' && /^[\w.-]{1,128}$/.test(v);
const coordinate = (v:unknown):v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0 && v <= 0x7fffffff;
function keys(value:unknown):value is (string | number)[] {
  return Array.isArray(value) && value.length <= 128 && value.every(v =>
    typeof v === 'string' ? v.length <= 512 && !/[\u0000-\u001f]/.test(v)
      : v === 0 || coordinate(v)) && JSON.stringify(value).length <= 4096;
}

export function readLocation(value:unknown): DiagnosticLocation | undefined {
  if (!value || typeof value !== 'object' || !('channel' in value) || !identifier(value.channel) ||
      !('code' in value) || !identifier(value.code)) return;
  const result: DiagnosticLocation = { channel: value.channel, code: value.code };
  if ('path' in value && logicalPath(value.path)) {
    result.path = value.path;
    if ('field' in value && keys(value.field) && value.field.length) result.field = [...value.field];
    if ('line' in value && coordinate(value.line)) {
      result.line = value.line;
      if ('column' in value && coordinate(value.column)) result.column = value.column;
    }
  }
  return result;
}
