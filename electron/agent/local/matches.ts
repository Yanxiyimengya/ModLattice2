import {isMainThread, parentPort, workerData} from 'node:worker_threads';

export interface SearchPattern { query:string; regex:boolean; caseSensitive:boolean }
export interface Batch { offsets:number[]; lengths:number[]; occurrences:number; lines:number }
export function compile({query,regex,caseSensitive}:SearchPattern) {
  const source=regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  return new RegExp(source,caseSensitive?'gmu':'gimu');
}

// A bounded batch of *positions*. Never materialize all matches of a large file.
export function positions(re:RegExp,text:string,start:number,limit:number):Batch {
  const offsets:number[]=[],lengths:number[]=[];
  let lines=0,occurrences=0,nextBreak=-1;
  re.lastIndex=start;
  for (;;) {
    const hit=re.exec(text);
    if (!hit) break;
    if (limit) {offsets.push(hit.index);lengths.push(hit[0].length);}
    if (hit.index>nextBreak) {
      lines++;
      nextBreak=text.indexOf('\n',hit.index);
      if (nextBreak<0) nextBreak=text.length;
    }
    occurrences++;
    if (limit && occurrences>=limit) break;
    if (!hit[0].length) {
      if (hit.index===text.length) break;
      re.lastIndex+=text.codePointAt(hit.index)!>65535?2:1;
    }
  }
  return {offsets,lengths,occurrences,lines};
}

if (!isMainThread && workerData?.type==='agent-regexp') {
  const re=compile(workerData);
  parentPort!.on('message',({text,start,limit})=>parentPort!.postMessage(positions(re,text,start,limit)));
}
