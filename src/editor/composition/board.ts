import {matches,message,tokens,inventory,type Family} from '../../../electron/platforms/bedrock/discovery/native';
import { reactive, shallowReactive, type InjectionKey } from 'vue';
import type { DockLayout } from 'lattice-ui';
import { BlockTree, rows, type Block, type Definition, type Location, type Row } from '../../../electron/composition/tree';

// The bottom connector extends outside the block's layout box.
export const connector = { left:23, width:28, depth:5.5 };

export type Action = { id: string; label: string; invoke: () => void };
export type Open = (event: MouseEvent) => void;
export type Word = 'workspace' | 'contents' | 'search' | 'actions' | 'moveUp' | 'moveDown' | 'duplicate' | 'remove'
  | 'collapse' | 'expand' | 'chooseParent' | 'noMatch' | 'insert';

export function createBlockDock(ratio = 24): DockLayout {
  return {
    version: 1,
    activeGroup: 'workspace',
    root: {
      kind: 'split',
      id: 'block-split',
      direction: 'horizontal',
      ratio,
      start: { kind: 'group', id: 'library', tabs: ['library'], active: 'library' },
      end: { kind: 'group', id: 'workspace', tabs: ['workspace'], active: 'workspace' },
    },
  };
}
export const stackHost: InjectionKey<{
  view: Board; locked?: boolean; word: (key: Word) => string;
  issues?: Map<string,string>; drag?: Block; target?: Location; denied?: string;
  offers: Map<string,Location[]>;
  select: (id:string) => void; toggle: (row:Row) => void;
  socket: (el:Element, done:() => void, opening:boolean) => void;
  popup: (event:MouseEvent, id:string, open:Open) => void;
  keys: (event:KeyboardEvent, row:Row, open:Open) => void;
  begin: (event:DragEvent, block:Block) => void;
}> = Symbol('stackHost');
export interface Board {
  model: BlockTree;
  tree: Block;
  selected: string;
  folded: Set<string>;
  offsets: { library: number; canvas: number; left: number };
  query: string;
}
export function board(model: BlockTree): Board {
  const view = shallowReactive<Board>({
    model, tree: model.tree, selected: model.tree.id, folded: reactive(new Set<string>()),
    offsets: { library: 0, canvas: 0, left: 0 }, query: '',
  });
  model.onChange(tree => {
    // On undo of insertion, keep the nearest surviving parent as the next drop target.
    if (!model.row(view.selected)) {
      const previous = rows(view.tree);
      let id = view.selected;
      while (!model.row(id)) id = previous.get(id)?.parent || tree.id;
      view.selected = id;
    }
    view.tree = tree;
  });
  return view;
}

// Order slots by definition, irrespective of the property order of the source.
export function visibleRows(view: Board) {
  const result: Row[] = [];
  function visit(block: Block) {
    if (view.folded.has(block.id)) return;
    for (const key of Object.keys(view.model.registry.get(block.type).slots ?? {})) {
      for (const child of block.slots[key] ?? []) {
        result.push(view.model.row(child.id)!);
        visit(child);
      }
    }
  }
  visit(view.tree);
  return result;
}

export function destinations(model: BlockTree, parent: Block, child: Block): Location[] {
  const slots = model.registry.get(parent.type).slots;
  return Object.keys(slots ?? {}).flatMap(slot => {
    if (!slots![slot].accepts.includes(child.type)) return [];
    const length = parent.slots[slot]?.length ?? 0;
    const lower = slots![slot].order ? 0 : length;
    for (let index = length; index >= lower; index--) {
      const at = { parent: parent.id, slot, index };
      if (model.canPlace(child, at)) return [at];
    }
    return [];
  });
}

export function groupPalette(list: Definition[], query: string) {
  const groups = new Map<string, Definition[]>(), term = query.trim().toLowerCase();
  for (const d of list) if (!d.hidden && (!term||matches(term,d.label,d.type,'minecraft:'+d.type,d.group,
    ...(['lootCondition','lootFunction','tradeFunction','filter'] as Family[]).filter(k=>Object.hasOwn(inventory[k],d.type)).map(k=>tokens(k,d.type)),
    ...['loot.','trade.','quest.'].flatMap(k=>[message(k+d.type,'zh-CN'),message(k+d.type,'en-US')])))) {
    const group = groups.get(d.group) ?? [];
    group.push(d);
    groups.set(d.group, group);
  }
  return groups;
}
