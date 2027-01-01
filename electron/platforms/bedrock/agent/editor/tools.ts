import { stackShape } from '../../items/catalog';
import { platformSummary } from './platform';
import {stockPreview} from '../../items/overrideSource';
import { context } from '../../compatibility/target';
import { compatibilityTool } from './compatibility';
import { zh } from '../../../../i18n/agent';
import { bytes, canonical, check, codeOf, digest, fail, object, type Dict } from '../../../../agent/node/data';
import type { Invocation, Step, Tool } from '../../../../agent/core/protocol';
import { choice, int, shape, str } from '../../../../agent/core/schema';
import { inspectModel, patchStack, readItem } from './bedrock';
import { resourceKind, type DraftPort } from './port';
import { projectPath } from '../../../../agent/content';

const resource = str(220, 'Exact item resourceId or virtual path from the resource index.');
const one = shape({ resource });
const select = (name: string) => (v: unknown) => object(v) && v.resource === name;

export type EditMode = 'steps' | 'command' | 'both';
export function editorTools(port: DraftPort, mode: EditMode = 'steps',activeFormat?:string): Tool[] {
  check(mode === 'steps' || mode === 'command'||mode==='both', 'bad_args');
  const target = port.profile ?? port.target;
  const range = stackShape(context(target,context(target).version));
  const adjustment = shape({ resource, size: int(range?.minimum ?? 1, range?.maximum ?? Number.MAX_SAFE_INTEGER) });
  async function snapshot(ctx: Invocation, path: string, kind: 'item' | 'model' = 'item') {
    ctx.assertCurrent();
    check(projectPath(path) || /^[\w.-]+:[\w.-]+$/.test(path), 'denied');
    check(resourceKind(path) === kind, 'wrong_resource');
    const doc = await port.read(ctx.identity, path);
    ctx.assertCurrent();
    check(
      typeof doc.text === 'string' &&
        bytes(doc.text) <= 512 * 1024 &&
        Number.isSafeInteger(doc.revision) &&
        doc.revision >= 0 &&
        typeof doc.dirty === 'boolean',
      'invalid_resource'
    );
    check(doc.resource === path, 'conflict');
    return doc;
  }
  async function preview(input: Dict, ctx: Invocation) {
    const path = input.resource as string;
    const id=port.resourceId?.(path);
    const before = ctx.latest(['item_read','item_edit','stack_change','stack_apply'], v=>object(v) && (v.resource===path || !!id && v.resourceId===id));
    // A preview already reads a validated snapshot. If the task has a prior
    // observation it must still match. Otherwise this snapshot is the baseline.
    const doc = await snapshot(ctx, path);
    const patch = patchStack(doc, port.profile ?? port.target, input.size as number);
    if (object(before)) check(before.revision === doc.revision && before.hash === patch.details.hash, 'conflict');
    return patch;
  }
  function previousPreview(input: Dict, ctx: Invocation):Dict {
    const key=input.resource as string,id=port.resourceId?.(key);
    const prior = ctx.latest('stack_preview', v=>select(key)(v)||!!id&&object(v)&&v.resource===id);
    check(object(prior) && prior.to === input.size, 'not_ready');
    return {...prior,resource:key};
  }
  function verifiedReceipt(result: Dict, details: Dict) {
    check(
      result.resource === details.resource &&
        result.hash === details.nextHash &&
        result.saved === false &&
        result.changed === details.changed &&
        Number.isSafeInteger(result.revision) &&
        (result.changed ? Number(result.revision) > Number(details.revision) : result.revision === details.revision),
      'verification_failed'
    );
    return {
      resource: result.resource!,
      revision: result.revision!,
      hash: result.hash!,
      changed: result.changed!,
      saved: false,
    };
  }
  function reviewed(x: Dict, ctx: Invocation): Dict {
    const seen = ctx.reviewed;
    check(
      seen &&
        seen.target === x.resource &&
        object(seen.details) &&
        seen.details.resource === x.resource &&
        seen.details.to === x.size,
      'not_ready'
    );
    return seen.details;
  }
  async function commit(x: Dict, ctx: Invocation, prior: Dict) {
    const { details, replacement } = await preview(x, ctx);
    check(canonical(prior) === canonical(details), 'conflict');
    ctx.assertCurrent();
    check(ctx.expiresAt !== undefined && Date.now() < ctx.expiresAt, 'denied');
    const result = await port.compareAndApply(
      ctx.identity,
      {
        operation: ctx.operation,
        resource: x.resource as string,
        revision: details.revision as number,
        beforeHash: details.hash as string,
        replacement,
      },
      { signal: ctx.signal, assertCurrent: ctx.assertCurrent, expiresAt: ctx.expiresAt }
    );
    return verifiedReceipt(result, details);
  }
  async function confirm(x: Dict, ctx: Invocation, result: Dict) {
    // After the commit, a mismatch cannot be treated as an uncommitted conflict.
    try {
      const doc = await snapshot(ctx, x.resource as string);
      const after = readItem(doc, port.profile ?? port.target).summary;
      check(
        after.hash === result.hash &&
          after.revision === result.revision &&
          after.stack === x.size &&
          (!result.changed || after.dirty === true),
        'verification_failed'
      );
      const readback = { ...result, stack: x.size!, dirty: doc.dirty };
      if (!port.diagnostics) return { ...readback, verified:true };
      try {
        const diagnostics = await port.diagnostics(ctx,doc.revision,doc.resource);
        return { ...readback, verified:diagnostics.errors===0, diagnostics };
      } catch (error) {
        return { ...readback, verified:false, diagnostics:null, issue:codeOf(error) };
      }
    } catch {
      return fail('uncertain');
    }
  }
  const tools: Tool[] = [
    {
      name: 'project_overview',
      access: 'read',
      version: '2',
      description: 'Get the ModLattice authoring mode, default targets, explicit platform overrides and resource counts.',
      tags: zh['agent.tags.overview'].split(' '),
      input: shape(),
      async run(_, ctx) {
        const names = await port.list(ctx.identity);
        ctx.assertCurrent();
        const kinds = names.map(resourceKind);
        return {
          format:'modlattice',...platformSummary(port.creation?.defaultScope??'bedrock',port.profile??port.target,port.creation),
          items: kinds.filter((k) => k === 'item').length,
          models: kinds.filter((k) => k === 'model').length,
        };
      },
    },
    compatibilityTool(port,activeFormat),
    {
      name: 'resource_list',
      access: 'read',
      version: '2',
      description:
        'List authorized item or model paths by kind or label. Use index_search for IDs and all resource types. Page size 20.',
      tags: zh['agent.tags.resources'].split(' '),
      input: shape({ kind: choice('item', 'model'), query: str(96), offset: int(0, 30_000) }, []),
      async run(input, ctx) {
        const q = ((input.query ?? '') as string).toLowerCase(),
          offset = (input.offset ?? 0) as number;
        const names = await port.list(ctx.identity);
        const labeled = new Set(q && port.searchLabels ? await port.searchLabels(ctx.identity, q) : []);
        ctx.assertCurrent();
        const list = names.filter((path) => {
          const kind = resourceKind(path);
          return (
            kind && (!input.kind || input.kind === kind) && (path.toLowerCase().includes(q) || labeled.has(path))
          );
        });
        return {
          resources: list.slice(offset, offset + 20),
          count: list.length,
          next: list.length > offset + 20 ? offset + 20 : null,
        };
      },
    },
    {
      name: 'item_read',
      access: 'read',
      version: '1',
      description: 'Read an item definition, identifier, stack size and draft revision. For a PNG use project_image instead.',
      tags: zh['agent.tags.item'].split(' '),
      input: one,
      run: async (x, ctx) => {
        const target=port.profile??port.target;
        const {summary}=readItem(await snapshot(ctx,x.resource as string),target);
        if (summary.override) {
          const preview=await stockPreview(target,String(summary.id));
          if (preview && (!summary.icon || summary.icon===preview.key)) {
            const {content,...reference}=preview;
            summary.vanillaReference={...reference,dimensions:{...reference.dimensions},referenceOnly:true};
          }
        }
        return summary;
      },
    },
    {
      name: 'model_inspect',
      access: 'read',
      version: '1',
      description: 'Inspect Bedrock geometry identifiers and bone/cube counts.',
      tags: zh['agent.tags.model'].split(' '),
      input: shape({
        resource: str(220, 'Model resourceId or virtual path from the resource index.'),
      }),
      run: async (x, ctx) => inspectModel(await snapshot(ctx, x.resource as string, 'model')),
    },
    {
      name: 'stack_preview',
      access: 'read',
      version: '2',
      description: 'Read the draft and preview changing stack size. No edit.',
      tags: zh['agent.tags.preview'].split(' '),
      input: adjustment,
      run: async (x, ctx) => (await preview(x, ctx)).details,
    },
    {
      name: 'stack_apply',
      access: 'draft',
      version: '2',
      description: 'Request one undoable draft change matching stack_preview. Does not save.',
      tags: zh['agent.tags.apply'].split(' '),
      input: adjustment,
      async preview(x, ctx) {
        const details = previousPreview(x, ctx);
        const doc = await snapshot(ctx, x.resource as string);
        check(
          doc.revision === details.revision && doc.dirty === details.dirty && digest(doc.text) === details.hash,
          'conflict'
        );
        return { target: x.resource as string, details };
      },
      async run(x, ctx) {
        const prior = previousPreview(x, ctx);
        check(canonical(reviewed(x, ctx)) === canonical(prior), 'conflict');
        return commit(x, ctx, prior);
      },
      async receipt(operation, who, input, ctx) {
        const result = await port.receipt(who, operation);
        if (result) return verifiedReceipt(result, previousPreview(input, ctx));
        return undefined;
      },
    },
    {
      name: 'stack_verify',
      access: 'read',
      version: '1',
      description:
        'Read back expected stack size. If this task edited the item, also verify its exact revision and bytes.',
      tags: zh['agent.tags.verify'].split(' '),
      input: adjustment,
      async run(x, ctx) {
        const path = x.resource as string;
        const after = readItem(await snapshot(ctx, path), port.profile ?? port.target).summary;
        const id=port.resourceId?.(path);
        const applied = ctx.latest('stack_apply', v=>select(path)(v)||!!id&&object(v)&&v.resourceId===id);
        if (object(applied)) check(applied.revision === after.revision && applied.hash === after.hash, 'conflict');
        check(after.stack === x.size, 'verification_failed');
        return {
          verified: true,
          resource: path,
          revision: after.revision!,
          stack: x.size!,
          dirty: after.dirty!,
          scope: 'item component only',
        };
      },
    },
  ];
  if (mode === 'steps') return tools;
  // Command profile: the host owns preview, consent, commit and readback.
  const change: Tool = {
    name: 'stack_change',
    version: '2',
    evidence: {verified:true},
    access: 'draft',
    input: adjustment,
    tags: zh['agent.tags.change'].split(' '),
    description:
      'Preview, apply under the current project policy and verify an undoable stack size change. Never saves.',
    async preview(x, ctx) {
      const { details } = await preview(x, ctx);
      return { target: x.resource as string, details };
    },
    async run(x, ctx) {
      const result = await commit(x, ctx, reviewed(x, ctx));
      return confirm(x, ctx, result);
    },
    async receipt(operation, who, input, ctx) {
      const result = await port.receipt(who, operation);
      if (!result) return undefined;
      return confirm(input, ctx, verifiedReceipt(result, reviewed(input, ctx)));
    },
  };
  return [...tools.filter((t) => mode==='both'||!t.name.startsWith('stack_')), change];
}

export function stackPlan(resource: string, size: number): Step[] {
  return [
    { title: 'item_read', tool: 'item_read', input: { resource } },
    { title: 'stack_preview', tool: 'stack_preview', input: { resource: { $ref: '0.resource' }, size } },
    {
      title: 'stack_apply',
      tool: 'stack_apply',
      input: { resource: { $ref: '1.resource' }, size: { $ref: '1.to' } },
    },
    { title: 'stack_verify', tool: 'stack_verify', input: { resource: { $ref: '2.resource' }, size } },
  ];
}

// Expose a path as a typed choice only for an unambiguous resource kind.
// With multiple same-kind paths, let the index resolve labels. Access
// is still rechecked by the document owner at every read and commit.
// Recreate tools (and revoke the old authority) whenever the selection changes.
export async function selectedEditorTools(
  port: DraftPort,
  who: Invocation['identity'],
  mode: EditMode = 'command'
): Promise<Tool[]> {
  const tools = editorTools(port, mode);
  const names = [...new Set(await port.list(who))];
  check(
    names.every((name) => resourceKind(name)),
    'denied'
  );
  const chosen = names.length <= 8 && bytes(JSON.stringify(names)) <= 384;
  if (!chosen) return tools;
  return tools.flatMap((tool) => {
    if (!tool.input.properties.resource) return [tool];
    const kind = tool.name === 'model_inspect' ? 'model' : 'item';
    const paths = names.filter((p) => resourceKind(p) === kind).sort();
    if (!paths.length) return [];
    if (paths.length > 1) return [tool];
    const input = structuredClone(tool.input);
    input.properties.resource = choice(...paths);
    return [{ ...tool, input }];
  });
}
