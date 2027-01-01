import { itemReference } from '../items/references';
import {legacyName} from '../native/geometry';
import {stackData} from '../compatibility/stackEvidence';
import { findNodeAtLocation, getNodeValue, getNodePath, parseTree, type Node } from 'jsonc-parser';
import type { TextDocument } from 'vscode-languageserver-textdocument';
import type { CompletionItem } from 'vscode-languageserver-types';
import type { Diagnostic, Position, Range } from '../../../language/protocol';
import type { WorkspaceIndex } from './mct/lsp/WorkspaceIndex';
import { jsonPattern } from './patterns';

import { components, itemKey } from '../trade/references';
import {stockItem} from '../items/overrides';
import { vanillaItems } from './versions';
import { biomeTags, biomeTypes } from '../compatibility/biomeFilters';
import { vanillaNames } from '../compatibility/vanilla';
import { sampleKeys } from '../compatibility/catalogKeys';
import { nativeSymbols, nativeSpelling, type NativeSymbol } from './nativeNavigation';
import {subpackLocation,variantRoot} from '../native/subpacks';

type Kind = NativeSymbol['kind'] | 'trade table' | 'geometry' | 'animation' | 'controller' | 'render controller' | 'particle';
interface Symbol {
  path: string; kind: Kind; name: string; definition: boolean; range: Range;
  native?:boolean;fileOnly?:boolean;companion?:boolean;command?:boolean;style?:NativeSymbol['style'];
}
export const nodeRange = (doc: TextDocument, node: Node, inner = false) => ({
  start: doc.positionAt(node.offset + Number(inner)), end: doc.positionAt(node.offset + node.length - Number(inner)),
});
export const inside = (p: Position, r: Range) =>
  (p.line > r.start.line || (p.line === r.start.line && p.character >= r.start.character))
  && (p.line < r.end.line || (p.line === r.end.line && p.character <= r.end.character));
export function walk(node: Node, visit: (n: Node) => void) {
  visit(node);
  node.children?.forEach(child => walk(child, visit));
}
const tables: Record<string, Kind> = { animations: 'animation', animation_controllers: 'controller', render_controllers: 'render controller' };

// Only record structurally meaningful strings. The same text in a display name or script is not an atlas key.
export class ResourceLinks {
  private byFile = new Map<string, Symbol[]>();
  // Completion needs insertion order across names. Exact lookup needs every same-name
  // definition (including duplicates) before applying the current pack links.
  private definitions = new Map<Kind, { all: Set<Symbol>; named: Map<string, Symbol[]> }>();
  constructor(readonly index: WorkspaceIndex, readonly assets: Set<string>, private target: import('../compatibility/target').TargetLike) {}
  layer(path:string) {
    const pack=this.index.getPackForFile(path);
    return pack?.type==='resource'?subpackLocation(path,{rp:pack.root+'/'}):undefined;
  }
  relative(path:string) {
    return this.layer(path)?.relative??this.index.getPackRelativePath(path);
  }
  private visible(path:string,folder?:string) {
    const layer=this.layer(path);
    if (layer) return layer.folder===folder && !layer.unsafe;
    if (!folder) return true;
    const pack=this.index.getPackForFile(path);
    return pack?.type!=='resource' || !this.byFile.has(variantRoot(pack.root+'/',folder)+this.index.getPackRelativePath(path));
  }
  update(path: string, doc?: TextDocument) {
    const rows: Symbol[] = [];
    for (const old of this.byFile.get(path) ?? []) {
      if (!old.definition) continue;
      const defs = this.definitions.get(old.kind)!;
      defs.all.delete(old);
      const list = defs.named.get(old.name)!;
      list.splice(list.indexOf(old), 1);
      if (!list.length) defs.named.delete(old.name);
    }
    this.byFile.delete(path);
    if (!doc || !jsonPattern.test(path) && !/\.(?:mcstructure|mcfunction|lang)$/i.test(path)) return;
    const relative = this.relative(path);
    if (!relative) return;
    // A temporarily malformed override still shadows its base document.
    this.byFile.set(path,rows);
    const fileOnly=/\.(?:mcfunction|lang)$/i.test(relative);
    const tree = fileOnly?undefined:parseTree(doc.getText());
    if (!tree && !fileOnly) return;
    const atlas = /^textures\/(item|terrain)_texture\.json$/i.exec(relative);
    const record=(row:Symbol)=>{
      if (row.kind==='trade item') row.name=stockItem(this.target,row.name)?.canonical || row.name;
      const {kind,name,definition}=row;
      rows.push(row);
      if (definition) {
        let defs = this.definitions.get(kind);
        if (!defs) this.definitions.set(kind, defs = { all: new Set(), named: new Map() });
        defs.all.add(row);
        const list = defs.named.get(name) ?? [];
        list.push(row);
        defs.named.set(name, list);
      }
    };
    const side=this.index.getPackForFile(path)?.type;
    if (side==='behavior'||side==='resource') {
      for (const symbol of nativeSymbols(relative,side==='behavior'?'bp':'rp',doc,tree)) record({...symbol,path});
    }
    if (!tree || /\.(?:mcstructure)$/i.test(path)) {this.byFile.set(path,rows);return;}
    const add = (kind: Kind, n: Node, definition = false, name = String(n.value)) => {
      record({ path, kind, name, definition, range: nodeRange(doc, n, true) });
    };
    walk(tree, n => {
      if (n.type !== 'string') return;
      const key = n.parent?.type === 'property' && n.parent.children?.[0] === n;
      const keys = getNodePath(n);
      const [root, second] = keys;
      const last = keys.at(-1);
      if (key) {
        if (relative.startsWith('models/') && keys.length===1) {
          const match=legacyName.exec(String(root));
          if (match) {
            const [,id,base]=match;
            // A single legacy key contains two independently navigable symbols.
            const at=n.offset+1,plain=n.length===String(root).length+2;
            const span=(start:number,length:number)=>plain?{start:doc.positionAt(start),end:doc.positionAt(start+length)}:nodeRange(doc,n,true);
            record({path,kind:'geometry',name:id,definition:true,range:span(at,id.length),native:true});
            if (base) record({path,kind:'geometry',name:base,definition:false,range:span(at+id.length+1,base.length),native:true});
          }
        }
        if (relative.startsWith('trading/') && keys.length === 1 && root === 'tiers') add('trade table',n,true,relative);
        if (atlas && root === 'texture_data' && keys.length === 2) add(atlas[1] === 'item' ? 'item icon' : 'terrain texture', n, true);
        if (keys.length === 2 && Object.hasOwn(tables, root)) add(tables[root], n, true);
        return;
      }
      if ((root === 'minecraft:item' || root === 'minecraft:block') && second === 'description' && keys.length === 3 && last === 'identifier') {
        if (root==='minecraft:item' && stockItem(this.target,n.value)) {
          record({path,kind:'trade item',definition:true,name:n.value,range:nodeRange(doc,n,true),native:true});
        } else add('trade item',n,true);
      }
      if ((root==='minecraft:block' || root==='minecraft:entity') && second==='description' && keys.length===3 && last==='identifier')
        add(root==='minecraft:block'?'block':'entity',n,true);
      if (relative.startsWith('recipes/') && String(root).startsWith('minecraft:recipe_') &&
          (last==='item' || ['input','output','reagent','result','addition','base','template'].includes(String(last))) &&
          !(String(root).endsWith('_brewing_mix') && last!=='reagent')) add('trade item',n,false,n.value ? itemKey(n.value,this.target,
            last==='item' && n.parent?.parent ? stackData(getNodeValue(n.parent.parent)) : undefined,'recipe') : '');
      if (relative.startsWith('loot_tables/') && last==='name' && property(n.parent?.parent,'type')?.value==='item')
        add('trade item',n,false,n.value ? itemKey(n.value,this.target,stackData(getNodeValue(n.parent!.parent!)),'loot') : '');
      if (root === 'tiers' && relative.startsWith('trading/') && last === 'item' &&
          /^(tiers\.\d+\.)(groups\.\d+\.)?trades\.\d+\.(wants|gives)\.\d+\.(choice\.\d+\.)?item$/.test(keys.join('.')))
        add('trade item',n,false,n.value ? itemKey(n.value,this.target,stackData(getNodeValue(n.parent!.parent!)),'trade') : '');
      if (root === 'minecraft:entity' && last === 'table' && components.includes(String(keys.at(-2))) &&
          (second === 'components' && keys.length === 4 || second === 'component_groups' && keys.length === 5))
        add('trade table',n);
      if (atlas && root === 'texture_data' && keys[2] === 'textures' && (last === 'textures' || last === 'path' || typeof last === 'number')) {
        return add('texture file', n);
      }
      if (root === 'minecraft:geometry' && keys.at(-2) === 'description' && last === 'identifier') add('geometry', n, true);
      if (root === 'particle_effect') {
        if (second === 'description' && keys.length === 3 && last === 'identifier') add('particle', n, true);
        if (second === 'description' && keys[2] === 'basic_render_parameters' && last === 'texture') add('texture file', n);
        if (second === 'events' && keys.at(-2) === 'particle_effect' && last === 'effect') add('particle', n);
      }
      if (root === 'minecraft:item' && second === 'components' && typeof keys[2]==='string') {
        const ref=itemReference(keys[2],keys.slice(3));
        if (ref==='icon') add('item icon',n);
        if (ref==='entity' || ref==='block') add(ref,n);
        if (ref==='stack') add('trade item',n,false,n.value ? itemKey(n.value,this.target) : '');
      }
      if (root === 'minecraft:block') {
        const item = keys.includes('minecraft:item_visual');
        const geo = item ? 'geometry' : 'minecraft:geometry';
        if (keys.at(-3) === (item ? 'material_instances' : 'minecraft:material_instances') && last === 'texture')
          add('terrain texture', n);
        if ((last === geo && keys.at(-2) === (item ? 'minecraft:item_visual' : 'components')) ||
            (keys.at(-2) === geo && last === 'identifier')) add('geometry', n);
      }
      if (root === 'minecraft:entity' && second === 'description' && keys[2] === 'animations' && keys.length === 4)
        add(n.value.startsWith('controller.') ? 'controller' : 'animation', n);
      if ((root === 'minecraft:attachable' || root === 'minecraft:client_entity') && second === 'description') {
        if (keys[2] === 'geometry') add('geometry', n);
        if (keys[2] === 'particle_effects' && keys.length === 4) add('particle', n);
        if (keys[2] === 'animations') add(n.value.startsWith('controller.') ? 'controller' : 'animation', n);
        if (keys[2] === 'render_controllers' && typeof last === 'number') add('render controller', n);
        if (keys[2] === 'textures' && n.value.startsWith('textures/')) add('texture file', n);
      }
    });
    this.byFile.set(path, rows);
  }
  private candidates(row: Symbol, name?: string, folder=this.layer(row.path)?.folder) {
    const defs = this.definitions.get(row.kind);
    if (!defs) return [];
    const pack = this.index.getPackForFile(row.path)!;
    const linked = this.index.packs.filter(p => p.type === 'resource' && p.uuid && pack.dependencies?.includes(p.uuid));
    const candidates = name === undefined ? [...defs.all] : defs.named.get(name) ?? [];
    return candidates.filter(x => {
      if (!this.visible(x.path,folder)) return false;
      const target = this.index.getPackForFile(x.path);
      if (row.native || x.native) {
        if (!target || !pack) return false;
        if (target.type===pack.type) return target===pack;
        // A client biome points back to its server-side definition. Respect
        // explicit pack links in either direction when matching this edge.
        const pairs=this.index.packs.filter(p=>p.type===target.type &&
          (p.uuid && pack.dependencies?.includes(p.uuid) || pack.uuid && p.dependencies?.includes(pack.uuid)));
        return !pairs.length || pairs.includes(target);
      }
      if (row.kind==='entity' || row.kind==='block' || row.kind === 'trade item' || row.kind === 'trade table' || row.kind === 'animation' || row.kind === 'controller') return target === pack;
      return pack.type === 'resource' ? target === pack : !linked.length || (target && linked.includes(target));
    });
  }
  at(path: string, pos: Position) { return this.byFile.get(path)?.find(row => !row.fileOnly && !(row.definition && !row.native && ['trade item','entity','block'].includes(row.kind)) && inside(pos, row.range)); }
  targets(row: Symbol) { return this.candidates(row, row.name); }
  references(row: Symbol, include: boolean) {
    const defs = this.targets(row);
    const folder=this.layer(row.path)?.folder;
    return [...this.byFile.values()].flat().filter(x => x.kind === row.kind && x.name === row.name &&
      (include || !x.definition) && (!folder || this.visible(x.path,folder)) &&
      this.candidates(x,x.name,folder).some(d => defs.includes(d)));
  }
  complete(row: Symbol): CompletionItem[] {
    if (row.kind === 'texture file' && (row.native || /\/particles\//i.test(row.path))) {
      const local=row.style==='relativeImage';
      const layer=this.layer(row.path);
      const root=this.index.getPackForFile(row.path)!.root+'/';
      const rel=this.relative(row.path)??'';
      const dir=local?rel.slice(0,rel.lastIndexOf('/')+1):'textures/';
      const prefixes=layer?[root,layer.prefix]:[root];
      const choices=new Set<string>();
      for (const file of this.assets) {
        const prefix=prefixes.find(p=>file.startsWith(p+dir));
        if (!prefix || !/\.(png|tga)$/i.test(file)) continue;
        const label=file.slice(prefix.length+(local?dir.length:0),-4);
        if (!local || !label.includes('/')) choices.add(label);
      }
      return [...choices].map(label=>({label,kind:17,textEdit:{range:row.range,newText:JSON.stringify(label).slice(1,-1)}}));
    }
    if (row.native) {
      if (row.definition || row.companion) return [];
      const ids=new Map<string,string|undefined>();
      for (const def of this.candidates(row)) ids.set(def.name,this.index.getPackRelativePath(def.path));
      const group=row.kind==='trade item'?'item':row.kind;
      if (group==='biomeType') for (const id of biomeTypes(this.target)) ids.set(id,undefined);
      if (group==='biomeTag') for (const tag of biomeTags(this.target).keys()) if (!ids.has(tag)) ids.set(tag,undefined);
      if (group==='locale'||group==='bpLocale')
        for (const id of sampleKeys(this.target,'locale')) if (!ids.has(id)) ids.set(id,undefined);
      if (group==='sound'||group==='namedSound'||group==='blockSound'||group==='musicDefinitions')
        for (const id of sampleKeys(this.target,group)) if (!ids.has(id)) ids.set(id,undefined);
      if (group==='block'||group==='biome'||group==='item'||group==='camera'||group==='entity')
        for (const id of vanillaNames(this.target,group)) if (!ids.has(id)) ids.set(id,undefined);
      return [...ids].map(([id,detail])=>{
        const label=nativeSpelling(row.style,id);
        return {label,detail,kind:18,textEdit:{range:row.range,newText:row.command?label:JSON.stringify(label).slice(1,-1)}};
      });
    }
    if (row.kind === 'trade item') {
      const ids = new Set([...this.candidates(row).map(x => x.name), ...vanillaItems(this.target)]);
      return [...ids].map(label => ({ label, kind:18, textEdit:{ range:row.range, newText:JSON.stringify(label).slice(1,-1) } }));
    }
    return this.candidates(row).map(x => ({
      label: x.name, kind: 18, detail: this.index.getPackRelativePath(x.path),
      textEdit: { range: row.range, newText: JSON.stringify(x.name).slice(1, -1) },
    }));
  }
  hasTradeItem(path: string, id: string) {
    return vanillaItems(this.target).has(id) || this.definitions.get('trade item')?.named.get(id)?.some(row =>
      this.index.getPackForFile(row.path) === this.index.getPackForFile(path)) === true;
  }
  diagnostics(path: string, draftIcons?: ReadonlyMap<string,string>): Diagnostic[] {
    const result: Diagnostic[] = [];
    for (const row of this.byFile.get(path) ?? []) {
      if (row.companion || row.native && ['biomeTag','biomeType','uiControl','uiVariable','terrain texture','item icon'].includes(row.kind)) continue;
      if ((row.kind==='sound'||row.kind==='namedSound'||row.kind==='blockSound'||row.kind==='musicDefinitions') && sampleKeys(this.target,row.kind).has(row.name)) continue;
      if (row.kind === 'trade item' || (row.kind==='block'||row.kind==='entity') && !row.name.includes(':')) continue; // domain check includes vanilla versions and data suffixes
      if (!row.name || row.definition || row.name.startsWith('minecraft:') || row.name.startsWith('geometry.full_block')) continue;
      if (row.kind==='render controller' && ['controller.render.item_default','controller.render.armor'].includes(row.name) ||
          row.kind==='texture file' && /^textures\/misc\/enchanted_(?:actor|item)_glint$/.test(row.name)) continue;
      // Vanilla resources used by the optional initial client description.
      if ((row.kind === 'geometry' && row.name === 'geometry.irongolem') ||
          (row.kind === 'render controller' && row.name === 'controller.render.default')) continue;
      if (row.kind === 'texture file') {
        if (row.name === 'textures/particle/particles' || row.name === 'textures/entity/iron_golem') continue;
        const pack = this.index.getPackForFile(path)!;
        const layer=this.layer(path);
        if ([pack.root+'/',layer?.prefix].some(prefix=>prefix &&
            ['', '.png', '.tga', '.jpg', '.jpeg'].some(ext => this.assets.has(prefix+row.name+ext)))) continue;
      } else if (this.targets(row).length) continue;
      // Staged keys participate only in the open document's resolution. They
      // must not become definitions for rename, export or closed disk files.
      if (row.kind === 'item icon' || row.kind === 'terrain texture') {
        const asset = draftIcons?.get(row.kind+':'+row.name);
        if (asset && this.assets.has(asset)) {
          const pack = this.index.getPackForFile(path);
          const target = this.index.getPackForFile(asset);
          const linked = this.index.packs.filter(p => p.type === 'resource' && p.uuid && pack?.dependencies?.includes(p.uuid));
          if (target?.type === 'resource' && (!linked.length || linked.includes(target))) continue;
        }
      }
      result.push({ severity: 2, range: row.range, code: row.kind === 'texture file' ? 'atlas:' + row.name : 'resource', source: 'Bedrock',
        data: row.kind === 'item icon' ? { iconKey: row.name } : undefined,
        message: 'No local ' + row.kind + ' definition for "' + row.name + '". Check linked packs or vanilla resources.' });
    }
    return result;
  }
}
export function property(tree: Node | undefined, ...keys: (string | number)[]) {
  return tree && findNodeAtLocation(tree, keys);
}
