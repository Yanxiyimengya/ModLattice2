import { documentJson, patch, type Roots } from '../bedrock';
import { textureFile } from '../../../texture';
import { textureChannels } from '../native/textureLayers';
import { atlasPath, readImports } from '../catalog';
import { terrainPath } from '../blocks/materials';
import { failure, msg } from '../../../i18n';
import { matches, readOwnership } from './atlas';
import { ReferenceGraph } from './graph';
import { scan, sourceKind } from './scan';
import type { PackWarnings } from '../compatibility/report';
import {atlasImages} from '../compatibility/catalogKeys';

// Build from the bytes accepted by the pack builder. A watcher snapshot may
// describe another revision and must never authorize an export.
export class PackReferences {
  constructor(private roots:Roots,readonly graph=new ReferenceGraph(),private overrides?:Map<string,import('./graph').Facts>) {}
  add(path:string,text:string,doc:unknown) {
    const kind = sourceKind(path,this.roots);
    if (!kind) return;
    const facts = scan(path,this.roots,text,doc);
    if (facts.issue) throw failure('errors.file',{path,reason:facts.issue});
    this.graph.replace(path,facts);
  }
  async validate(root:string,files:Record<string,Uint8Array>,required:Set<string>,review?:PackWarnings) {
    const rp = this.roots.rp!;
    const atlas = this.overrides?.get(atlasPath(rp))?.path??atlasPath(rp);
    const data = this.graph.files.get(atlas);
    if (required.size && !data) {
      if (!review) throw failure('errors.noAtlas');
      review.capture(atlas,failure('errors.noAtlas'),'reference');
    }
    const paths = new Map<string,string[]>();
    const images=atlasImages(this.graph.target,p=>Object.hasOwn(files,p));
    for (const u of data?.uses ?? []) if (u.from?.type==='icon' && u.type==='texture') {
      let alternatives = paths.get(u.from.id);
      if (!alternatives) paths.set(u.from.id,alternatives=[]);
      alternatives.push(/\.(png|tga|jpe?g)$/i.test(u.value)?u.id:textureFile(u.value.replaceAll('\\','/').replace(/^\.\//,''),images.has));
    }
    const checked=new Map<string,boolean>();
    function invalid(path:string) {
      if (!Object.hasOwn(files,path)) return !images.stock.has(path);
      if (!checked.has(path)) {
        try {
          if (/\.(png|tga)$/i.test(path)) textureChannels(path,files[path]);
          checked.set(path,true);
        } catch {checked.set(path,false)}
      }
      return !checked.get(path);
    }
    for (const key of required) {
      const variants = paths.get(key);
      if (data && (!variants?.length || variants.some(invalid))) {
        if (!review) throw failure('errors.noPng',{key});
        review.block({path:atlas,field:['texture_data',key],message:msg('errors.noPng',{key}),code:'reference'});
      }
    }
    const imports = this.overrides?{}:(await readImports(root)).files;
    for (const [name,rule] of Object.entries(imports)) {
      if (!name.startsWith(rp) || files[name.slice(rp.length)]) continue;
      const id = name.slice(rp.length);
      if (rule.kind!=='texture' && rule.kind!=='audio') continue;
      const native = rule.kind==='audio' ? id.replace(/\.(?:wav|ogg)$/i,'') : id;
      for (const use of this.graph.uses(rule.kind,native)) {
        if (use.from && ['icon','terrain','sound'].includes(use.from.type) && !this.graph.used(use.from.type,use.from.id)) continue;
        if (!review) throw failure('errors.file',{path:use.path,reason:msg('errors.missingAsset',{path:name})});
        review.block({path:use.path,field:use.field,code:'reference',message:msg('errors.missingAsset',{path:name})});
      }
    }
    for (const native of this.graph.files.values()) {
      for (const use of native.uses) {
        // Vanilla and linked packs can provide external definitions. Only
        // require local resolution for inventory keys and known local variants.
        if (use.type==='icon' && paths.has(use.id) && paths.get(use.id)!.some(invalid)) {
          if (!review) throw failure('errors.file',{path:native.path,reason:msg('errors.noPng',{key:use.id})});
          if (!required.has(use.id)) review.block({path:native.path,field:use.field,code:'reference',message:msg('errors.noPng',{key:use.id})});
        }
        if (use.type==='model' && this.graph.resolve('model',use.id).length>1) {
          if (!review) throw failure('errors.duplicateId',{id:use.id});
          review.block({path:native.path,field:use.field,code:'reference',message:msg('errors.duplicateId',{id:use.id})});
        }
      }
    }
    if (this.overrides) return;
    // External edits can orphan an editor mapping. Omit it in the in-memory
    // output without modifying the project or a hand-authored definition.
    const {records} = await readOwnership(root);
    for (const row of records.values()) {
      const type = row.atlas===atlas ? 'icon' : row.atlas===terrainPath(rp) ? 'terrain' : undefined;
      if (!type || this.graph.used(type,row.key)) continue;
      if ([...this.graph.variants.values()].some(rows=>[...rows.values()].some(f=>f.uses.some(u=>u.type===type && u.id===row.key)))) continue;
      const relative = row.atlas.slice(rp.length);
      if (!files[relative]) continue;
      const text = Buffer.from(files[relative]).toString('utf8');
      if (matches(row,documentJson(relative,text).texture_data?.[row.key]))
        files[relative] = Buffer.from(patch(text,['texture_data',row.key],undefined,relative));
    }
  }
}
