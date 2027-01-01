import { computed, shallowReactive, shallowRef, watch, type Ref } from 'vue';
import { findNodeAtLocation, parseTree } from 'jsonc-parser';
import { LocatedError } from '../../../electron/diagnostics/issue';
import type { DiagnosticLocation } from '../../../electron/diagnostics/location';
import { documentJson } from '../../../electron/platforms/bedrock/bedrock';
import { diagnostic, t, type Text } from '../../../electron/i18n';
import { BlockTree, type Block, type Codec, type Params, type Registry, type Rules } from '../../../electron/composition/tree';
import { nativeText, type SlotFormat } from '../../../electron/platforms/bedrock/composition/nativeText';
import type { Document, useDocuments } from '../documents';
import { board, type Board } from './board';

interface Adapter {
  registry: Registry;
  rules: Rules;
  codec: Codec<Params>;
  initial: (tree: Block) => string;
  format?: SlotFormat;
}
interface History {
  state: Board; versions: Map<number, Block>; target: string; text: string; current: Block; codec: Codec<Params>;
}

function boardFailure(doc: Document, reason: unknown): Text {
  const message = diagnostic(reason);
  if (typeof message === 'string') return message;
  const issue = reason instanceof LocatedError ? reason.issue : undefined;
  const field = issue?.field;
  const location: DiagnosticLocation = {
    channel: 'board', code: issue?.code ?? message.key, path: doc.path, field,
    line: issue?.line, column: issue?.column,
  };
  if (!location.line && field && doc.model) {
    const tree = parseTree(doc.model.getValue().replace(/^\uFEFF/, ' '));
    const keys = [...field];
    while (tree && keys.length && !findNodeAtLocation(tree, keys)) keys.pop();
    const node = tree && findNodeAtLocation(tree, keys);
    if (node) {
      const start = doc.model.getPositionAt(node.offset);
      location.line = start.lineNumber;
      location.column = start.column;
    }
  }
  return { ...message, location };
}

export function useNativeBoard(docs: ReturnType<typeof useDocuments>, active: Ref<boolean>, locked: Ref<boolean>,
    target: () => string, notify: (text: Text) => void, init: (version: string) => Adapter) {
  const cache = new WeakMap<Document, History>();
  const state = shallowRef<Board>();
  // A switch to source or to another document does not fix a failed table.
  // Keep the finding only for this exact model revision and target. A new
  // target gets its own map, so switching back cannot revive a stale result.
  const failures = computed(() => {
    void target();
    return shallowReactive(new WeakMap<Document, { path: string; revision: number; message: Text }>());
  });
  const problems = computed(() => docs.files.flatMap(doc => {
    const failed = failures.value.get(doc);
    if (!failed || failed.path !== doc.path) return [];
    const message = doc.revision === failed.revision ? failed.message : undefined;
    return message || doc.dirty ? [{ path: doc.path, message, dirty: doc.dirty }] : [];
  }));
  const error = computed(() => problems.value.find(row => row.path === docs.current.value?.path)?.message);
  function load(doc: Document, text: string, version: string): History {
    const adapter = init(version);
    const tree = adapter.codec.read(documentJson(doc.path,text));
    const model = new BlockTree(adapter.registry, adapter.rules, tree, 0);
    const state = board(model);
    state.selected = adapter.initial(tree);
    const versions = new Map([[doc.model!.getAlternativeVersionId(), model.tree]]);
    const history = { codec:adapter.codec, state, versions, text, current: model.tree, target: version };
    model.onChange((next, kind) => {
      if (kind === 'set') return;
      try {
        if (doc !== docs.current.value || locked.value || doc.model!.getValue() !== history.text) throw Error(t('studio.changed'));
        const result = nativeText(history.text, history.current, next, adapter.format,doc.path);
        docs.replaceJson(doc, history.text, result);
        history.text = doc.model!.getValue();
        history.current = next;
        versions.set(doc.model!.getAlternativeVersionId(), next);
        if (versions.size > 100) versions.delete(versions.keys().next().value!);
      } catch (e) {
        model.set(history.current, false);
        notify(diagnostic(e));
      }
    });
    return history;
  }
  // Monaco owns document history. Its alternative revision restores stable node identities on undo.
  watch([active, docs.current, () => docs.current.value?.revision, target], () => {
    const doc = docs.current.value;
    if (!doc?.model || !active.value) { state.value = undefined; return; }
    try {
      const text = doc.model.getValue(), version = target();
      let h = cache.get(doc);
      if (!h || h.target !== version) {
        h = load(doc, text, version);
        cache.set(doc, h);
      } else if (h.text !== text) {
        const id = doc.model.getAlternativeVersionId();
        const tree = h.versions.get(id) ?? h.codec.read(documentJson(doc.path,text));
        h.state.model.set(tree, false);
        h.text = text;
        h.current = h.state.tree;
        h.versions.set(id, h.state.tree);
      }
      if (!doc.dirty) failures.value.delete(doc);
      state.value = h.state;
    } catch (e) {
      failures.value.set(doc, { path: doc.path, revision: doc.revision, message: boardFailure(doc, e) });
      state.value = undefined;
    }
  }, { immediate: true });

  return { state, error, problems };
}
