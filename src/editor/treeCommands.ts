import { nextTick, type Ref } from 'vue';
import type { LTree, TreeRenameRequest } from 'lattice-ui';
import { diagnostic, type Text } from '../../electron/i18n';

// Document commands only. LTree handles its own navigation and editing.
export function treeCommandEvent(event: KeyboardEvent) {
  return event.target === event.currentTarget && !event.defaultPrevented && !event.isComposing && event.keyCode !== 229 &&
    !event.altKey && !document.querySelector('dialog[open], [role=menu]:not([inert])');
}

// LTree reports both inline and blur failures. The workbench shows the reason
// once. Keep the original write revision only if the user can retry this edit.
export function reportRenameFailure(tree: Readonly<Ref<InstanceType<typeof LTree> | undefined>>,
  notify: (reason: Text) => void, release: () => void) {
  return async (_: TreeRenameRequest, message: string) => {
    notify(diagnostic(message));
    await nextTick();
    if (!tree.value?.$el.querySelector('.l-tree-rename')) release();
  };
}
