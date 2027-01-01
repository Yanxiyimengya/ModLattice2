import {documentJson,object} from '../bedrock';
import {failure} from '../../../i18n';
import {featureKeys,namedIds,nativeKinds,profile,type NativeKind} from './registry';

// Standalone files have no pack path. Prefer a documented root, then an exact
// singleton filename and shape. Never guess a JSON type from an arbitrary id.
export function identifyNative(name:string,text?:string) {
  const leaf=name.split(/[\\/]/).at(-1)!;
  const stem=leaf.replace(/(?:\.texture_set)?\.[^.]+$/i,'');
  let kind:NativeKind|undefined;
  if (/\.mcstructure$/i.test(leaf)) kind='structure';
  if (/\.mcfunction$/i.test(leaf)) kind='function';
  let identifier:string|undefined;
  if (text!==undefined && /\.json$/i.test(leaf)) {
    let doc;
    try {doc=documentJson(leaf,text)}
    catch (error) {
      // A detached UI file can start with a multi-line comment.
      doc=documentJson('ui/'+leaf,text);
      if (!object(doc) || typeof doc.namespace!=='string' && !Array.isArray(doc.base_size) && !Array.isArray(doc.frames)) throw error;
    }
    if (object(doc)) {
      const matches=nativeKinds.filter(k=>{const root=profile(k).root;return root && Object.hasOwn(doc,root)});
      if (featureKeys(doc).length) matches.push('feature');
      if (matches.length===1) kind=matches[0];
      if (!matches.length) {
        if (object(doc.sound_definitions)) kind='soundDefinitions';
        else if (leaf==='music_definitions.json') kind='musicDefinitions';
        else if (leaf==='sounds.json') kind='soundEvents';
        else if (leaf==='biomes_client.json' && object(doc.biomes)) kind='biomeCatalog';
        else if (leaf==='tick.json' && Array.isArray(doc.values)) kind='tick';
        else if (leaf==='blocks.json') kind='blockCatalog';
        else if (leaf==='_ui_defs.json' && Array.isArray(doc.ui_defs)) kind='uiDefs';
        else if (leaf==='_global_variables.json') kind='uiVariables';
        else if (typeof doc.namespace==='string') kind='uiScreen';
        else if (Array.isArray(doc.base_size) || Array.isArray(doc.frames) && object(doc.meta)) kind='uiTexture';
      }
    } else if (Array.isArray(doc) && leaf==='flipbook_textures.json') kind='flipbook';
    else if (Array.isArray(doc) && leaf==='language_names.json') kind='languageNames';
    else if (Array.isArray(doc) && leaf==='texture_list.json') kind='textureList';
    if (kind && ['description','preset'].includes(profile(kind).id)) {
      identifier=namedIds(kind,doc,leaf)[0];
      if (!identifier) throw failure('errors.identifierMissing');
    }
  }
  if (!kind) throw failure('native.importError');
  return {kind,stem,identifier};
}
