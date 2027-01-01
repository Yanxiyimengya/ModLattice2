import { computed, inject, provide, shallowReactive, shallowRef, watch, watchEffect, type InjectionKey, type WatchSource } from 'vue';
import { display, msg, type Key, type Message, type Text } from '../../electron/i18n';
import { logicalPath, readLocation } from '../../electron/diagnostics/location';
import type { LogEntry } from './consoleMessages';

const formRows: InjectionKey<Map<string, LogEntry>> = Symbol('form-feedback');

// One snapshot per workbench. Draft changes never append to the history log.
export function provideFormFeedback() {
  const rows = shallowReactive(new Map<string, LogEntry>());
  provide(formRows, rows);
  return computed(() => [...rows.values()]);
}

export interface FieldFeedback {
  label: string;
  reason?: string;
  resource?: string;
}

export function useFieldFeedback(id: string, field: FieldFeedback, locate: () => void) {
  const rows = inject(formRows, undefined);
  if (!rows) return;
  watchEffect(cleanup => {
    const { label, reason, resource } = field;
    if (!reason) return;
    const path = logicalPath(resource) ? resource : undefined;
    rows.set(id, {
      id, path, source: label, level: 'error', location: label,
      message: [path, label, reason].filter(Boolean).join(' · '),
      action: { icon: 'arrowUpRight', tooltip: reason, label, run: locate }
    });
    cleanup(() => rows.delete(id));
  });
}

// Only errors that identify this field are bound to its submitted value.
// Reject late responses even when an edit has already restored the old text.
export function useFieldRejection(draft: WatchSource, codes: readonly Key[]) {
  const rejected = shallowRef<Message>();
  let revision = 0;
  watch(draft, () => {
    revision++;
    rejected.value = undefined;
  }, { flush: 'sync' });
  function submitted() {
    const at = revision;
    return (reason: Text) => {
      if (typeof reason === 'string' || !codes.includes(reason.key)) return false;
      if (at === revision) rejected.value = reason;
      return true;
    };
  }
  return { submitted, reason: computed(() => rejected.value ? display(rejected.value) : '') };
}

// Ordinary failures describe the operation, not one of its editable values.
// Keep the structured IPC evidence. A modal never routes a click through to
// the editor underneath it, even if its message has a document location.
export function useOperationFeedback(id: string, operation: { label: string; reason: Text }) {
  const rows = inject(formRows, undefined);
  if (!rows) return;
  watchEffect(cleanup => {
    const { label, reason } = operation;
    if (!reason) return;
    const at = typeof reason === 'string' ? undefined : readLocation(reason.location);
    const path = at?.path;
    const location = at?.line ? at.line + ':' + (at.column ?? 1) : at?.field?.join('.');
    const detail = typeof reason === 'string' ? reason : { ...reason, location: at };
    const message = path && typeof detail !== 'string' && detail.key !== 'errors.file'
      ? msg('errors.file', { path, reason: detail }) : detail;
    rows.set(id, { id, path, source: label, level: 'error', location, message });
    cleanup(() => rows.delete(id));
  });
}
