import {read,record} from '../../../electron/serialization/values';
import { computed, type Ref } from 'vue';
import { findNodeAtLocation, parseTree } from 'jsonc-parser';
import { object, resourceJson, type Catalog, type Entry } from '../../../electron/platforms/bedrock/bedrock';
import { particleIssues } from '../../../electron/platforms/bedrock/particles/diagnostics';
import { diagnostic, msg } from '../../../electron/i18n';
import type { LogEntry } from '../consoleMessages';
import type { useDocuments } from '../documents';

export interface ParticleDraft {
  data: Record<string, unknown>;
  texture: string;
  material: string;
  facing: string;
  identifier: string;
}

export function useParticles(target: () => string, docs: ReturnType<typeof useDocuments>,
    catalog: Ref<Catalog>, entry: Ref<Entry | undefined>) {
  // The draft depends on Monaco's revision. Catalog updates alone must not restart a simulation.
  const active = computed(() => entry.value?.kind === 'particle');
  const parsed = computed(() => {
    const doc = docs.current.value;
    if (!active.value || !doc?.model || !doc.revision) return;
    const text = doc.model.getValue();
    try {
      const data = resourceJson(text);
      const issues = particleIssues(data, target());
      const effect = data?.particle_effect;
      if (!object(effect) || !object(effect.description) || !object(effect.components ?? {})) return { text, issues };
      const description = effect.description;
      const render = record(description.basic_render_parameters);
      const board = record(read(effect,'components','minecraft:particle_appearance_billboard'));
      const str = (x: unknown) => typeof x === 'string' ? x : '';
      const draft: ParticleDraft = {
        data, identifier: str(description.identifier),
        texture: str(render?.texture), material: str(render?.material),
        facing: str(board?.facing_camera_mode) || 'rotate_xyz',
      };
      return { text, issues, draft };
    } catch (error) {
      return { text, issues: [{ path: [], severity: 'error' as const, message: diagnostic(error) }] };
    }
  });
  const draft = computed(() => !docs.current.value?.sourceMode ? parsed.value?.draft : undefined);
  const problems = computed<LogEntry[]>(() => {
    const record = parsed.value, doc = docs.current.value;
    if (!record || !doc?.model) return [];
    const issues = [...record.issues];
    const id = record.draft?.identifier;
    if (id && catalog.value.objects.some(item => item.kind === 'particle' && item.path !== doc.path && item.id === id)) {
      issues.push({ path: ['particle_effect', 'description', 'identifier'], severity: 'error', message: msg('errors.idTaken') });
    }
    if (!issues.length) return [];
    const model = doc.model;
    const tree = parseTree(record.text);
    return issues.map(({ path, severity, message }, i) => {
      const keys = [...path];
      while (tree && keys.length && !findNodeAtLocation(tree, keys)) keys.pop();
      const node = tree && findNodeAtLocation(tree, keys);
      const a = model.getPositionAt(node?.offset ?? 0);
      const b = model.getPositionAt((node?.offset ?? 0) + (node?.length ?? 0));
      const location = a.lineNumber + ':' + a.column;
      return {
        id: 'particle:' + doc.path + ':' + i, level: severity, location,
        message: msg('errors.file', { path: path.join('.') || doc.path, reason: message }),
        action: { icon: 'arrowUpRight', label: msg('workbench.goTo'), tooltip: doc.path + ' / ' + location, primary: true,
          run: () => void docs.navigate(doc.path, { startLineNumber: a.lineNumber, startColumn: a.column,
            endLineNumber: b.lineNumber, endColumn: b.column }) },
      };
    });
  });
  return { draft, problems };
}
