import { createScanner, findNodeAtLocation, parseTree, type Node } from 'jsonc-parser';
import { object, documentJson } from '../bedrock';
import type { Block, Value } from '../../../composition/tree';

// A codec can map a child list to a single native object, or omit an inactive slot.
export type SlotFormat = (owner: Block, key: string) => 'single' | 'array' | 'omit';

// Retain the original lexical token of each untouched field, even after moving its owner.
// This also protects integers outside JS precision and original escape sequences.
export function nativeText(text: string, before: Block, after: Block, format?: SlotFormat, path = '') {
  documentJson(path,text);
  const source = parseTree(text.replace(/^\uFEFF/,' '))!;
  const original = new Map<string, { node: Node; block: Block }>();
  function collect(block: Block, node: Node) {
    original.set(block.id, { node, block });
    for (const [key, children] of Object.entries(block.slots)) {
      children.forEach((child, i) => collect(child, findNodeAtLocation(node, format?.(block,key) === 'single' ? [key] : [key,i])!));
    }
  }
  collect(before, source);
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const indent = text.match(/\n([ \t]+)"/)?.[1] ?? '  ';
  const raw = (n: Node) => text.slice(n.offset, n.offset + n.length);
  type Part = { value:string; from?:Node; key?:string };
  // Preserve comments between entries as well as inside them. Source ranges
  // are keyed by the value node, so a moved card keeps its leading notes.
  function join(items:Part[], level:number, node:Node|undefined, record:boolean) {
    const [open,close]=record?['{','}']:['[',']'];
    const sep=eol+indent.repeat(level);
    const gaps=new Map<Node,{before:string; key:string; after:string}>();
    let tail=items.length?sep:'';
    if (node?.type===(record?'object':'array')) {
      const children=node.children??[];
      let start=node.offset+1;
      for (let i=0;i<children.length;i++) {
        const child=children[i], value=record?child.children![1]:child;
        const end=child.offset+child.length;
        let after='';
        if (i+1<children.length) {
          const between=text.slice(end,children[i+1].offset);
          const scan=createScanner(between,true);
          scan.scan(); // the separating comma, skipping comments containing commas
          after=between.slice(0,scan.getTokenOffset());
          gaps.set(value,{before:text.slice(start,child.offset),key:text.slice(child.offset,value.offset),after});
          start=end+scan.getPosition();
        } else {
          gaps.set(value,{before:text.slice(start,child.offset),key:text.slice(child.offset,value.offset),after});
          start=end;
        }
      }
      tail=text.slice(start,node.offset+node.length-1);
    }
    const rows=items.map(item=>{
      const trivia=item.from && gaps.get(item.from);
      if (trivia && item.from) gaps.delete(item.from);
      return (trivia?.before??sep+indent) + (trivia?.key??(record?JSON.stringify(item.key)+': ':'')) +
        item.value + (trivia?.after??'');
    });
    for (const trivia of gaps.values()) {
      const notes=trivia.before+trivia.after;
      if (notes.includes('/')) tail=notes+tail;
    }
    return open+rows.join(',')+tail+close;
  }
  function renderParam(now: Value, prev: Value | undefined, node: Node | undefined, depth: number): string {
    if (node && JSON.stringify(now) === JSON.stringify(prev)) return raw(node);
    if (Array.isArray(now) && Array.isArray(prev)) {
      const taken=new Set<number>();
      return join(now.map((v,i) => {
        const j=prev.findIndex((old,index)=>!taken.has(index) && JSON.stringify(old)===JSON.stringify(v));
        const index=j<0?i:j;
        taken.add(index);
        const from=node && findNodeAtLocation(node,[index]);
        return {from,value:renderParam(v,prev[index],from,depth+1)};
      }), depth,node,false);
    }
    if (object(now)) return join(Object.entries(now).map(([key,v])=>{
      const from=node && findNodeAtLocation(node,[key]);
      return {key,from,value:renderParam(v,object(prev)&&!Array.isArray(prev)?prev[key]:undefined,from,depth+1)};
    }),depth,node,true);
    return JSON.stringify(now);
  }
  function render(b: Block, level: number): string {
    const old = original.get(b.id) ?? (b.copiedFrom ? original.get(b.copiedFrom) : undefined);
    if (old && JSON.stringify(b) === JSON.stringify(old.block)) return raw(old.node);
    const fields = new Set([...(old?.node.children?.map(p => p.children![0].value as string) ?? []),
      ...Object.keys(b.params), ...Object.keys(b.slots)]);
    const parts: Part[] = [];
    for (const key of fields) {
      const from=old && findNodeAtLocation(old.node,[key]);
      if (Object.hasOwn(b.slots, key)) {
        const form = format?.(b, key);
        if (form === 'omit') continue;
        const list = b.slots[key];
        parts.push({key,from,value:form==='single' ? render(list[0],level+1)
          : join(list.map(c=>({from:original.get(c.id)?.node,value:render(c,level+2)})),level+1,from,false)});
      }
      else if (Object.hasOwn(b.params,key)) parts.push({key,from,
        value:renderParam(b.params[key],old?.block.params[key],from,level+1)});
    }
    return join(parts,level,old?.node,true);
  }
  const result = text.slice(0, source.offset) + render(after, 0) + text.slice(source.offset + source.length);
  documentJson(path,result);
  return result;
}
