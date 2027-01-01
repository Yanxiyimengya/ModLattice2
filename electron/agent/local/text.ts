import { bytes, check, clean, noSecrets, Fault, type Dict } from '../core/data';
import { textLimit } from '../content';
import type {Upload} from '../tasks';

export function jsonUpload<K extends string>(files:Upload<K>[]|undefined,index:unknown) {
  const file=files?.[Number(index)-1];
  check(file && 'text' in file && /\.json$/i.test(file.name),'wrong_resource');
  const source=file.original??file.text;
  check(checkedText(source)===file.text && file.text.trim(),'invalid_resource');
  return {name:file.name,source};
}

// Scan the whole source before slicing, including data outside the requested range.
export function checkedText(raw: string) {
  check(typeof raw === 'string' && bytes(raw) <= textLimit, 'too_large');
  const text = raw.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
  check(text === clean(text) && !/[\ud800-\udfff]/u.test(text), 'invalid_resource');
  noSecrets(text);
  // Also catch service credentials embedded in source code and connection URLs.
  const assignment = /\b(?:client[_-]?secret|auth[_-]?token|secret[_-]?access[_-]?key|token)\b["']?\s*[:=]\s*["']?[^\s"']{8,}/i;
  const credentials = /\b[a-z][\w+.-]{0,24}:\/\/[^\s/:@"']+:[^\s/@"']+@|\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/i;
  check(!assignment.test(text) && !credentials.test(text), 'sensitive');
  return text;
}
export function prefix(text: string, limit: number, charge: (s: string) => number) {
  let lo = 0, hi = Math.min(text.length, limit * 3);
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (charge(text.slice(0, mid)) <= limit) lo = mid;
    else hi = mid - 1;
  }
  if (/[\ud800-\udbff]/.test(text[lo - 1] ?? '')) lo--;
  return text.slice(0, lo);
}
export function excerpt(text: string, offset = 0, query?: string,limit=3000,length?:number): Dict {
  if(offset>text.length)throw new Fault('bad_args',false,'Offset exceeds the source length of '+text.length+' normalized UTF-16 characters. Use the returned next offset.');
  check(offset>=0 && !/[\udc00-\udfff]/.test(text[offset] ?? ''), 'bad_args');
  const match = query ? text.indexOf(query, offset) : offset;
  if (match < 0) return { found: false, length: text.length };
  const part=length===undefined?text.slice(match):text.slice(match,match+length);
  const value = prefix(part, limit, s => bytes(JSON.stringify(s)));
  if(!value.length&&match<text.length&&length!==undefined)throw new Fault('bad_args',false,'The requested character length would split a Unicode character. Increase length or use the returned next offset.');
  const end = match + value.length;
  return { offset: match, text: value, length: text.length, next: end < text.length ? end : null };
}

export function diff(before:string,after:string,showLines=false) {
  let start=0, end=0;
  while(start<before.length && before[start]===after[start]) start++;
  while(end<Math.min(before.length,after.length)-start && before.at(-1-end)===after.at(-1-end)) end++;
  if (start && /[\ud800-\udbff]/.test(before[start-1])) start--;
  if (end && /[\udc00-\udfff]/.test(before.at(-end)!)) end--;
  // Include nearby source on narrow edits so a one-character change shows
  // the statement or field that it affects. Avoid expanding minified JSON.
  if (showLines && before!==after) {
    const left=before.slice(0,start).lastIndexOf('\n')+1;
    const newline=before.indexOf('\n',before.length-end);
    const right=newline<0 ? 0 : before.length-newline;
    if (start-left+end-right<=1000) {
      start=left;
      end=right;
    }
  }
  // Review payloads disallow control characters. Preserve the actual bytes for
  // hashing and writing, and make carriage returns visible in the preview.
  const display=(s:string)=>s.slice(start,s.length-end).replace(/\r/g,'␍');
  return {offset:start,removed:display(before),inserted:display(after)};
}
