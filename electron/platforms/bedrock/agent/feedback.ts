import type { Call } from '../../../agent/core/protocol';
import type { Code } from '../../../agent/core/data';

// Shared keys keep the editor's explanation aligned with the model observation.
export function correction(call: Call, code: Code) {
  const {name,input} = call;
  if (code === 'ambiguous_texture') return 'ambiguous_texture';
  if (name.startsWith('resource_delete') && ['bad_args','conflict','not_found'].includes(code)) return 'deleteHelp';
  if (name==='compatibility_check') return 'compatibilityHelp';
  if (name.startsWith('molang_')) return 'molangHelp';
  if (name.startsWith('script_')) return 'scriptHelp';
  if (['worldgen_edit','worldgen_preview','block_preview','block_edit','document_preview','document_edit','document_save'].includes(name)) return 'documentHelp';
  if (name.startsWith('content_')) return 'contentHelp';
  if (name==='texture_preview' || name==='texture_register') return 'atlasHelp';
  if (name==='project_export' && code==='conflict') return 'exportScope';
  if (name.startsWith('translation_')) return 'translationHelp';
  if (!['bad_args','invalid_json','wrong_resource','not_found','invalid_resource','not_ready','unsupported'].includes(code))
    return;
  if (name === 'attachment_read') return 'attachmentHelp';
  if (name === 'texture_import') return 'importHelp';
  if (name === 'project_image' || /\.(png|tga)$/i.test(String(input.resource ?? input.path)))
    return 'imageHelp';
  if (name === 'item_read' || name.startsWith('stack_')) return 'itemHelp';
  if (name === 'model_inspect') return 'geometryHelp';
  if (name === 'item_save') return 'saveHelp';
  if (name.startsWith('item_')) return 'editHelp';
  if (name === 'project_read' || name === 'document_inspect') return 'textHelp';
  if (name === 'resource_references') return 'referenceHelp';
  return 'argumentHelp';
}
