import { h } from 'vue';
import { createPropertyEditorRegistry, type PropertyEditor, type PropertyEditorRegistry, type PropertyKind } from 'lattice-ui';
import ResourceInput from './ResourceInput.vue';
import ResourceField from './ResourceField.vue';
import type { Selection } from './selection';

// Keep Lattice's proposal validation, reset and editor identity checks intact.
const builtins=createPropertyEditorRegistry();
const resource:PropertyEditor<'resource'>={
  ...builtins.get('resource')!,
  render:({control,field,update,action})=>h(ResourceField,{
    ...control,provider:field.provider as Selection,types:field.types,modelValue:field.value,
    grid:true,'onUpdate:modelValue':update,onLocate:()=>action('locate'),
  }),
};
export const resourceRegistry:PropertyEditorRegistry={
  register:builtins.register,
  get<K extends PropertyKind>(kind:K) {
    return kind==='resource' ? resource as PropertyEditor<K> : builtins.get(kind);
  },
};

// Preserve text validation for IDs that may come from a pack outside the catalog.
export function referenceRegistry(id:string,provider:()=>Selection):PropertyEditorRegistry {
  const text=builtins.get('text')!;
  const editor:PropertyEditor<'text'>={
    ...text,
    render:ctx=>ctx.field.id===id?h(ResourceInput,{
      ...ctx.control,provider:provider(),modelValue:ctx.field.value,
      'onUpdate:modelValue':ctx.update,onLocate:()=>ctx.action('locate'),
    }):text.render(ctx),
  };
  return {
    register:builtins.register,
    get<K extends PropertyKind>(kind:K) {
      return kind==='text'?editor as PropertyEditor<K>:resourceRegistry.get(kind);
    },
  };
}
