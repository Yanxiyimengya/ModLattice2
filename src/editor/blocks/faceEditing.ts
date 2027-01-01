import { provide, ref, shallowRef, type InjectionKey } from 'vue';
import type { Face } from '../../../electron/platforms/bedrock/blocks/materials';
import { resourceType } from '../drag';

export type FaceHighlight = { face: Face; group: readonly Face[]; dragging: boolean };
interface FaceTarget {
  highlight: () => FaceHighlight | undefined;
  drag: (event: DragEvent, hit?: Face) => void;
}

// One workbench, one temporary drop target. Only the mounted inspector owns
// the edit operation (including its permutation, confirmation and undo step).
export const faceEditingKey: InjectionKey<ReturnType<typeof provideFaceEditing>> = Symbol('block faces');
export function provideFaceEditing() {
  const target = shallowRef<FaceTarget>();
  const hover = ref<Face>();
  let source = '';
  function begin(event: DragEvent) {
    // Chromium protects DataTransfer.getData during dragover. Remember the ID
    // only for feedback, then verify the actual drop against the live catalog.
    source = event.dataTransfer?.getData(resourceType) ?? '';
    hover.value = undefined;
  }
  function end() {
    source = '';
    hover.value = undefined;
  }
  const editing = { target, hover, begin, end, source: () => source };
  provide(faceEditingKey, editing);
  return editing;
}
