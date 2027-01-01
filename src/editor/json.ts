import { parseTree, type Node, type ParseError } from 'jsonc-parser';
import {documentComments} from '../../electron/platforms/bedrock/bedrock';

export interface JsonField {
  path: string[];
  offset: number;
  length: number;
  kind: 'boolean' | 'string' | 'number';
  value: string | boolean;
}

export interface JsonSnapshot {
  revision: number;
  fields: JsonField[];
  truncated: boolean;
}

// Keep source offsets instead of reserializing the object. A field edit can
// replace one literal without changing formatting or any unrecognized fields.
export function snapshot(text: string, revision: number,path=''): JsonSnapshot | undefined {
  const errors: ParseError[] = [];
  const root = parseTree(text, errors, { disallowComments: !documentComments(path) });
  if (!root || errors.length) return;
  const result: JsonSnapshot = { revision, fields: [], truncated: false };

  function visit(node: Node, path: string[]): boolean {
    const { type, children, offset, length } = node;
    if (type === 'object') {
      const keys = new Set<string>();
      return (children ?? []).every(property => {
        const [key, value] = property.children!;
        if (keys.has(key.value)) return false;
        keys.add(key.value);
        return visit(value, [...path, key.value]);
      });
    }
    if (type === 'array') return (children ?? []).every((item, i) => visit(item, [...path, String(i)]));
    if (type === 'string' || type === 'number' || type === 'boolean') {
      if (result.fields.length >= 80 || length > 2048 || (type === 'string' && /[\r\n]/.test(node.value))) {
        result.truncated = true;
      } else {
        result.fields.push({ path, offset, length, kind: type, value: type === 'number' ? text.slice(offset, offset + length) : node.value });
      }
    }
    return true;
  }
  return visit(root, []) ? result : undefined;
}

export function literal(field: JsonField, value: string | boolean) {
  if (field.kind !== 'number') return JSON.stringify(value);
  const text = String(value).trim();
  return /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(text) ? text : undefined;
}
