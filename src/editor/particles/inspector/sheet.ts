import { object } from '../../../../electron/platforms/bedrock/bedrock';
import type { Data } from './fields';

export interface Sheet {
  columns:number; rows:number; first:number; last:number; animated:boolean;
}
const pair = (a:unknown): a is number[] => Array.isArray(a) && a.length===2 && a.every(Number.isFinite);
const positive = (n:unknown):n is number => typeof n==='number' && Number.isSafeInteger(n) && n>0;
const close = (a:number,b:number) => Math.abs(a-b) <= 8*Number.EPSILON*Math.max(1,Math.abs(a),Math.abs(b));
export function cell(sheet:Sheet,frame:number) {
  return [(frame-1)%sheet.columns,Math.floor((frame-1)/sheet.columns)];
}
export function sheetIssue(s:Sheet) {
  if (![s.columns,s.rows,s.first,s.last].every(positive) || Math.max(s.columns,s.rows)>4096 ||
    Math.max(s.first,s.last)>s.columns*s.rows) return 'invalidSheet';
  const [x,y]=cell(s,s.first), [u,v]=cell(s,s.last);
  if (x!==u && y!==v) return 'crossRow';
}

export function nativeSheet(uv:Data,s:Sheet) {
  if (sheetIssue(s)) return;
  const w=uv.texture_width ?? 1, h=uv.texture_height ?? 1;
  if(!positive(w)||!positive(h))return;
  const size=[w/s.columns,h/s.rows];
  const [x,y]=cell(s,s.first), [u,v]=cell(s,s.last);
  const base=[x*size[0],y*size[1]];
  if (!s.animated) {
    if (uv.flipbook!==undefined) return;
    return {...uv,uv:base,uv_size:size};
  }
  const step=[Math.sign(u-x)*size[0],Math.sign(v-y)*size[1]];
  const book=uv.flipbook ?? {frames_per_second:8,loop:true,stretch_to_lifetime:false};
  if(!object(book))return;
  return {...uv,flipbook:{...book,base_UV:base,size_UV:size,step_UV:step,max_frame:Math.max(Math.abs(u-x),Math.abs(v-y))+1}};
}

// Invert only aligned, rectangular cells with a representable constant stride.
// A horizontal step cannot jump back to the first column of the following row.
export function readSheet(uv:Data):Sheet | undefined {
  const w=uv.texture_width ?? 1, h=uv.texture_height ?? 1;
  const book=uv.flipbook;
  if (!positive(w) || !positive(h) || (book!==undefined && !object(book))) return;
  const size=book ? book.size_UV : uv.uv_size ?? [1,1];
  const base=book ? book.base_UV ?? [0,0] : uv.uv ?? [0,0];
  const step=book ? book.step_UV ?? [0,0] : [0,0];
  const count=book ? book.max_frame : 1;
  if (!pair(size) || !pair(base) || !pair(step) || size.some(n=>n<=0) || !positive(count)) return;
  if (book && ((book.frames_per_second!==undefined && !Number.isFinite(book.frames_per_second)) ||
    ['stretch_to_lifetime','loop'].some(key=>book[key]!==undefined && typeof book[key]!=='boolean'))) return;
  const [columns,rows]=[Math.round(w/size[0]),Math.round(h/size[1])];
  const [x,y]=base.map((n,i)=>Math.round(n/size[i]));
  const [dx,dy]=step.map((n,i)=>Math.round(n/size[i]));
  if (!close(columns*size[0],w) || !close(rows*size[1],h) ||
    !close(x*size[0],base[0]) || !close(y*size[1],base[1]) ||
    !close(dx*size[0],step[0]) || !close(dy*size[1],step[1]) ||
    Math.abs(dx)+Math.abs(dy)>1 || (count>1 && !dx && !dy)) return;
  const u=x+dx*(count-1), v=y+dy*(count-1);
  if (Math.min(x,y,u,v)<0 || Math.max(x,u)>=columns || Math.max(y,v)>=rows) return;
  const s={columns,rows,first:y*columns+x+1,last:v*columns+u+1,animated:!!book};
  return sheetIssue(s) ? undefined : s;
}
