import type { Kind } from '../bedrock';
import type { TargetLike } from '../compatibility/target';
import type {StackData,StackRole} from '../compatibility/stackEvidence';
import {itemKey} from '../trade/references';
import { stockItems } from '../items/overrides';
import type { Text } from '../../../i18n';
import {groundLayer,type GroundData,type GroundLayer} from '../native/groundLayer';
import {traceAssembly,type AssemblyNode,type AssemblyReport} from '../native/assembly';

export type Registry = Kind | 'icon' | 'terrain' | 'sound' | 'render' | 'stack' | 'uiControl' | 'uiVariable' | 'biomeTag' | 'biomeType' | 'locale' | 'bpLocale' | 'namedSound' | 'blockSound';
export type Field = (string | number)[];
export interface Point {
  path: string;
  field: Field;
  span?: [number, number];
  key?: boolean;
}
export interface Definition extends Point { type: Registry; id: string }
export interface Use extends Definition {
  /** The declaration containing this field, or its BP owner for a companion document. */
  from?: Definition;
  value: string;
  slot?: string;
  companion?: boolean;
  fallbackFor?: string;
  stack?:{role:StackRole;data?:StackData};
  states?:unknown;
  multi?:'rotate'|'fixed';
  implicit?: boolean;
  inactive?: boolean;
}
export interface Alias extends Point { from: Definition; slot: string }
export interface Facts {
  path: string;
  kind: Kind;
  definitions: Definition[];
  // Many biomes can share a tag. Never apply uniqueness or deletion guards
  // to membership, even when only one local biome currently has the tag.
  memberships?: Definition[];
  // An RP subpack shadows by relative path. Keep its facts out of the base
  // registry and only materialize them in that option's own view.
  variant?:{folder:string;base:string;facts:Facts};
  assembly?: AssemblyNode;
  blockWater?:boolean;
  blockStates?:import('../compatibility/blockStates').BlockState[];
  clipsCollision?:boolean;
  structureHeight?:number;
  ground?:GroundData;
  featureGround?:number;
  featureRoot?:string;
  placementPass?:string;
  uses: Use[];
  aliases: Alias[];
  atlasEntries?: Record<string, unknown>;
  models?: Map<string, import('../blocks/materials').ModelInfo>;
  dynamic: (Point & { types: Registry[]; call: string })[];
  issue?: Text;
}
export interface Draft { path: string; text: string }
export interface ReferenceQuery {
  paths: string[];
  definition?: string;
  drafts?: Draft[];
  deleting?: boolean;
  review?:boolean;
  assembly?: boolean;
}
export interface User extends Point {
  kind: Registry;
  id: string;
  ownerPath?: string;
  target: Definition;
  via: Definition[];
  draft?: boolean;
  scope?: string;
  implicit?: boolean;
}
export interface Mapping extends Point {
  type: Registry;
  id: string;
  target: Definition;
  used: boolean;
  managed?: boolean;
  releasable?: boolean;
}
export interface RemovalReview {
  stamp:string;
  deleted:{path:string;hash:string}[];
  updated:string[];
  retained:{path:string;count:number}[];
}
export interface ReferenceReport {
  removal?:RemovalReview;
  assembly?: AssemblyReport;
  users: User[];
  mappings: Mapping[];
  dynamic: Facts['dynamic'];
  issues: { path: string; reason: Text }[];
  dependencies: { use: Use; definitions: Definition[]; ground?:GroundLayer }[];
}

export const mapping = (kind: Registry) => kind === 'icon' || kind === 'terrain' || kind === 'sound';
export const identity = (type: Registry, id: string) => type + ':' +
  (['texture','audio','script','trade','loot'].includes(type) ? id.toLowerCase() : id);
const keyOf = (row: Definition) => identity(row.type, row.id);

function index<T>(map: Map<string, Set<T>>, key: string, row: T, insert: boolean) {
  let rows = map.get(key);
  if (insert) {
    if (!rows) map.set(key, rows = new Set());
    rows.add(row);
  } else {
    rows?.delete(row);
    if (!rows?.size) map.delete(key);
  }
}

// Index declaration identity independently of its file. A geometry array, a
// controller table and an atlas are all files with multiple disjoint subgraphs.
export class ReferenceGraph {
  private readonly itemNames=new Map<string,string>();
  constructor(readonly target?:TargetLike) {
    if (target) for (const row of stockItems(target)) this.itemNames.set(row.name,row.canonical || row.name);
  }
  // Keep the source ID in every result. Only lookup keys use the paired
  // serialization/command names declared by this project's retail sample.
  private lookup(type:Registry,id:string,raw?:string,stack?:Use['stack']) {
    if (type==='stack' && raw && stack && this.target) return itemKey(raw,this.target,stack.data,stack.role);
    if (type!=='item' && type!=='stack') return id;
    return (raw && this.itemNames.get(raw)) || this.itemNames.get(id) || id;
  }
  readonly files = new Map<string, Facts>();
  readonly variants = new Map<string,Map<string,Facts>>();
  private definitions = new Map<string, Set<Definition>>();
  private incoming = new Map<string, Set<Use>>();
  private problems = new Map<string, Text>();
  private scripts = new Map<string, Facts['dynamic']>();

  private index(file: Facts, insert: boolean) {
    if (file.variant) {
      const {folder,base,facts}=file.variant;
      if (insert) {
        const rows=this.variants.get(folder)??new Map<string,Facts>();
        rows.set(base,facts);
        this.variants.set(folder,rows);
      } else {
        const rows=this.variants.get(folder);
        rows?.delete(base);
        if (!rows?.size) this.variants.delete(folder);
      }
    }
    for (const d of file.definitions) index(this.definitions,identity(d.type,this.lookup(d.type,d.id)),d,insert);
    for (const d of file.memberships??[]) index(this.definitions, keyOf(d), d, insert);
    for (const u of file.uses) if (!u.inactive) index(this.incoming,identity(u.type,this.lookup(u.type,u.id,u.value,u.stack)),u,insert);
    if (insert && file.issue) this.problems.set(file.path, file.issue);
    else this.problems.delete(file.path);
    if (insert && file.dynamic.length) this.scripts.set(file.path, file.dynamic);
    else this.scripts.delete(file.path);
  }
  replace(path: string, file?: Facts) {
    const before = this.files.get(path);
    if (before === file) return;
    if (before) this.index(before, false);
    if (file) {
      this.files.set(path, file);
      this.index(file, true);
    } else this.files.delete(path);
  }
  forVariant(folder:string) {
    const graph=new ReferenceGraph(this.target),rows=this.variants.get(folder);
    for (const [path,facts] of this.files) {
      if (!facts.variant && !rows?.has(path)) graph.replace(path,facts);
    }
    if (rows) for (const file of rows.values()) graph.replace(file.path,file);
    return graph;
  }
  affectedOverride(path:string) {
    const file=this.files.get(path);
    if (!file) return;
    for (const rows of this.variants.values()) {
      const direct=rows.get(path);
      if (direct) return direct.path;
      for (const layer of rows.values()) for (const use of layer.uses) {
        if (this.resolveUse(use).some(d=>d.path===path)) return layer.path;
      }
    }
  }
  // Synchronous overlays never escape the serialized operation, including on errors.
  overlay<T>(files: Facts[], read: () => T): T {
    const before = new Map(files.map(f => [f.path, this.files.get(f.path)]));
    try {
      for (const file of files) this.replace(file.path, file);
      return read();
    } finally {
      for (const [path, file] of before) this.replace(path, file);
    }
  }
  resolve(type: Registry, id: string): Definition[] {
    id=this.lookup(type,id);
    const exact = this.definitions.get(identity(type === 'stack' ? 'item' : type, id));
    if (!exact && type === 'stack') return this.resolve('block', id);
    return Array.from(exact ?? []);
  }
  resolveUse(use:Use) {
    const rows=this.resolve(use.type,this.lookup(use.type,use.id,use.value,use.stack));
    if (use.type==='texture' && /\.png$/i.test(use.id) && !/\.png$/i.test(use.value))
      rows.push(...this.resolve('texture',use.id.slice(0,-4)+'.tga'));
    return rows;
  }
  active(use:Use) {
    return !use.inactive && !(use.fallbackFor && this.definitions.has(identity(use.type,use.fallbackFor)));
  }
  *uses(type: Registry, id: string) {
    id=this.lookup(type,id);
    for (const u of this.incoming.get(identity(type, id)) ?? []) if (this.active(u)) yield u;
    if (type==='texture' && /\.tga$/i.test(id))
      for (const u of this.incoming.get(identity(type,id.slice(0,-4)+'.png'))??[])
        if (this.active(u) && !/\.png$/i.test(u.value)) yield u;
    if (type === 'item' || type === 'block' && !this.definitions.has(identity('item', id)))
      yield* this.incoming.get(identity('stack', id)) ?? [];
  }
  used(type: Registry, id: string, excluded?: Set<string>) {
    for (const u of this.uses(type, id)) if (!excluded?.has(u.path)) return true;
    return false;
  }
  issues(excluded?: Set<string>) {
    return Array.from(this.problems, ([path, reason]) => ({ path, reason })).filter(r => !excluded?.has(r.path));
  }
  // Short names in shared motion/render controllers belong to the binding
  // entity, never to a project-wide alias registry.
  private scoped(use: Use) {
    if (!use.slot || !use.from) return [];
    return (this.files.get(use.path)?.uses ?? []).flatMap(binding => {
      if (!binding.slot || binding.from?.id !== use.from!.id ||
          !['controller','behaviorController','animation','render','model'].includes(binding.type)) return [];
      return this.resolve(binding.type, binding.id).flatMap(owner =>
        this.files.get(owner.path)?.aliases.filter(a => a.from === owner && a.slot === use.slot) ?? []);
    });
  }
  query(query: ReferenceQuery, excluded = new Set(query.deleting ? query.paths : [])): ReferenceReport {
    if (this.variants.size) {
      const chosen=new Set(query.paths.map(p=>this.files.get(p)?.variant?.folder));
      if (chosen.size===1 && !chosen.has(undefined)) return this.forVariant([...chosen][0]!).query(query,excluded);
      const base=this.localQuery(query,excluded);
      const scoped=(path:string)=>!!this.files.get(path)?.variant;
      for (const name of this.variants.keys()) {
        if (!chosen.has(undefined) && !chosen.has(name)) continue;
        const layer=this.forVariant(name).localQuery({...query,assembly:false},excluded);
        base.users.push(...layer.users.filter(u=>scoped(u.path) || scoped(u.target.path) || u.via.some(d=>scoped(d.path))));
        base.mappings.push(...layer.mappings.filter(m=>scoped(m.path) || scoped(m.target.path)));
        base.dependencies.push(...layer.dependencies.filter(d=>scoped(d.use.path)));
      }
      return base;
    }
    return this.localQuery(query,excluded);
  }
  private localQuery(query:ReferenceQuery,excluded:Set<string>):ReferenceReport {
    const drafts = new Set(query.drafts?.map(d => d.path));
    const report: ReferenceReport = { users: [], mappings: [], dynamic: [], issues: this.issues(excluded), dependencies: [] };
    const types = new Set<Registry>();
    const emitted = new Set<string>();
    const selected = new Set(query.paths);
    if (query.assembly && !query.deleting && selected.size===1) report.assembly=traceAssembly(this,query.paths[0]);
    for (const path of selected) {
      for (const use of this.files.get(path)?.uses ?? []) {
        if (!this.active(use) || query.definition && use.from?.id!==query.definition) continue;
        const definitions=this.resolveUse(use);
        const from=this.files.get(path);
        const data=selected.size===1 && !query.deleting && use.type==='structure' && definitions.length===1 &&
          from?.featureRoot==='minecraft:structure_template_feature'?this.files.get(definitions[0].path)?.ground:undefined;
        const ground=data?groundLayer(data,from?.featureGround??0):undefined;
        report.dependencies.push({use,definitions,...ground?{ground}:{}});
      }
      const file=this.files.get(path);
      if (!file) continue;
      const roots=file.memberships?.length && !query.deleting && !excluded.has(path)
        ? file.definitions.concat(file.memberships):file.definitions;
      for (const target of roots) {
        if (query.definition && target.id !== query.definition &&
          !(target.type==='biomeTag' && file.definitions[0]?.id===query.definition)) continue;
        // Each selected definition gets its own traversal. Visit a declaration
        // once per root, but retain every field that points at it.
        const seen = new Set<string>();
        const queue = [{ def: target, via: [] as Definition[] }];
        for (const { def, via } of queue) {
          const key = keyOf(def);
          if (seen.has(key)) continue;
          seen.add(key);
          types.add(def.type);
          for (const use of this.uses(def.type, def.id)) {
            // A companion's identifier associates it with its BP owner. It is
            // a direct dependency of that owner, never an extra use of every
            // texture, controller or drop reachable through the owner.
            if (excluded.has(use.path) || via.length && use.companion) continue;
            const from = use.from;
            const point = { path: use.path, field: use.field, key: use.key, span: use.span };
            if (from && mapping(from.type)) {
              report.mappings.push({ ...point, type: from.type, id: from.id, target,
                used: this.used(from.type, from.id, excluded) });
            } else {
              const owner = (from && this.resolve(from.type, from.id).find(d => d.path === from.path))
                ?? (from && this.resolve(from.type, from.id)[0]);
              const add = (at: Point, source = from, scope?: string) => {
                const kind = source?.type ?? this.files.get(at.path)!.kind;
                const id = source?.id ?? '';
                const tag = JSON.stringify([path,target.id,at.path,at.field,at.span,id,scope]);
                if (emitted.has(tag)) return;
                emitted.add(tag);
                report.users.push({ path: at.path, field: at.field, span: at.span, key: at.key, target,
                  kind, id, via, scope, implicit: use.implicit,
                  ownerPath: owner?.path, draft: drafts.has(at.path) || drafts.has(use.path) || via.some(d => drafts.has(d.path)) });
              };
              add(point);
              for (const alias of this.scoped(use)) if (!excluded.has(alias.path)) add(alias, alias.from, from?.id);
            }
            if (from && def.type!=='biomeTag' && !seen.has(keyOf(from))) queue.push({ def: from, via: [from, ...via] });
          }
        }
      }
    }
    for (const [path, calls] of this.scripts) if (!excluded.has(path)) {
      for (const call of calls) if (!call.types.length || call.types.some(t => types.has(t))) report.dynamic.push(call);
    }
    return report;
  }
}
