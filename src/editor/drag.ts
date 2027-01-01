export { resourceDragType as resourceType } from 'lattice-ui';
export const folderType = 'application/x-modlattice-folder';
export type Slot = 'icon' | 'model' | 'material';
export function beginDrag(event: DragEvent, type: string, value: string) {
  if (!event.dataTransfer) return;
  event.dataTransfer.effectAllowed = 'copyMove';
  event.dataTransfer.setData(type, value);
}
