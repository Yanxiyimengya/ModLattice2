<script setup lang="ts">
import PackageContents from '../editor/native/PackageContents.vue';
import ArchiveContents from '../start/ArchiveContents.vue';
import type { ArchiveChoice } from '../../electron/platforms/bedrock/archive';
import { computed, ref } from 'vue';
import { LIcon, type IconName } from 'lattice-ui';
import { t } from '../../electron/i18n';
import type { Outcome } from '../../electron/agent/core/protocol';
import { object as recordValue, type Dict } from '../../electron/agent/core/data';
import type { Agent } from './useAgent';
import { label, toolName } from './labels';
import { projectText } from '../../electron/platforms/bedrock/agent/content';
import { correction } from '../../electron/platforms/bedrock/agent/feedback';
import DeletionFiles from './DeletionFiles.vue';
import MoveFiles from './MoveFiles.vue';
import McpMedia from './McpMedia.vue';
import ReplyCode from './ReplyCode.vue';

const props = defineProps<{
  outcome: Outcome;
  agent?: Agent;
  thread?: string;
  disabled?: boolean;
  draftOccupied?: boolean;
  defaultOpen?: boolean;
}>();
const emit = defineEmits<{ draft: [value: string]; reveal: [path: string, line?: number, column?: number, length?: number] }>();

const data = computed(() => {
  const r = props.outcome.result;
  if (!r.ok || !r.value || typeof r.value !== 'object' || Array.isArray(r.value)) return;
  return r.value;
});
type Hit = { path?: string; resourceId?:string; label: string; kind: string; identifier: string };
const resourceIds=computed(()=>data.value?.resourceIds as (string|null)[]|undefined);
type AssetHit = { path: string; kind: string };
const externalEntries = computed(() => data.value?.entries as AssetHit[] | undefined);
type Open = { path: string; dirty: boolean; revision: number };
type WorldPack = { id: string; role: string; version?: string; partner?: string };
type Assembly = { from: string; id: string; name?: string; status: string };
type Relation = { path?: string; field: string; id: string; draft: boolean };
type Match = { path: string; resourceId?:string; line?: number; column?: number; highlight?: number; matchLength?: number; count?: number; lines?: number; text: string; dirty?: boolean };
type Change = { path: string; from: unknown; to: unknown };
type Companion = { path: string };
type ApiHit = { owner: string; line: number; signature: string };
type ApiGroup = { query: string; count: number; matches: ApiHit[] };
type ScriptModule = { name: string; version: string; proposed?: boolean };
const candidates = computed(() => data.value?.candidates as ScriptModule[] | undefined);
type NativeIssue = { path?: string; line: number; column?: number; code?: string; pointer?: string; message: string; level?: 'error' | 'warning' };
type LanguageHit = { path?: string; resourceId?:string; line?: number; column?: number; kind?: string; replacement?: string; label?: string; description?: string; signature?: string; name?: string; allowed?: boolean; reason?: string; candidates?: string[] };
type Capability = { name: string; apiVersion?: string; status: string; reason?: string; candidates?: string[]; available?: string[] };
type FileRead = { path: string; text?: string };
type WebHit = { url: string; title: string; snippet: string };
const checks = computed(() => data.value?.results as Capability[] | undefined);
const hits = computed(() => (data.value?.matches ?? data.value?.items ?? data.value?.signatures) as LanguageHit[] | undefined);
type NativeFile = {
  path: string; bytes: number; edit?: { inserted: string; removed: string };
  patches?: { pointer: string; removed: string; inserted: string }[];
};
const comparison = computed(() => data.value?.comparisons as { target: string; errors: number; warnings: number; extension?: string; bytes?: number }[] | undefined);
const diagnostic = computed(() => data.value?.diagnostics as { errors: number; warnings: number; issues?: NativeIssue[] } | null | undefined);
const binding = computed(() => (data.value?.binding ?? (data.value?.references as { binding?: unknown })?.binding) as { key: string; path: string } | undefined);
const diff = computed(() => data.value?.edit as NativeFile['edit']);
const name = computed(() => props.outcome.call.name);
const totals = computed(() => data.value?.matchingFiles as { total: number; text: number; assets: number } | undefined);
const ok = computed(() => props.outcome.result.ok && data.value?.verified !== false && !data.value?.incomplete);
const errorLabel = computed(() => {
  const {call,result}=props.outcome;
  if(result.ok)return '';
  if(result.error==='conflict'){
    if(call.name==='project_export')return label('exportConflict');
    if(call.name==='external_assets'&&call.input.action==='list')
      return label(call.input.offset&&!call.input.snapshot?'missing_snapshot':'assetSnapshotChanged');
  }
  return label(result.error);
});

const advice = computed(() => {
  const { call, result } = props.outcome;
  if (!result.ok) {
    if(result.hint && (call.name.startsWith('mcp_') || ['tool_error','uncertain'].includes(result.error)))return result.hint;
    if(call.name==='external_assets'&&['missing_snapshot','conflict'].includes(result.error))return;
    if(result.error==='bad_args' && result.hint && /\binput\./.test(result.hint))return result.hint;
    if (result.hint && /MOLANG_|sdk-check-disabled|\.([tj]s) \d|Nearest keys:|· (?:Expected |Available fields:|Required fields:)|\.json \//.test(result.hint)) return result.hint;
    const key = correction(call, result.error);
    return key === result.error ? undefined : key ? label(key) : result.hint;
  }
});

const expanded = ref(!!props.defaultOpen);
const reqOpen = ref(false);
const rawOpen = ref(false);

const mcpMedia = computed<Dict[]>(() => {
  if (!props.outcome.call.name.startsWith('mcp_') || !props.outcome.result.ok) return [];
  const v = props.outcome.result.value;
  if (!recordValue(v) || !Array.isArray(v.mcpMedia)) return [];
  return v.mcpMedia.filter(recordValue);
});
const mcpImageCount = computed(() =>
  mcpMedia.value.filter(f => ['available', 'model_unsupported'].includes(String(f.previewStatus))).length
);
const isVisual = computed(() => {
  if (mcpImageCount.value > 0) return true;
  const d = data.value;
  if (d && (d.kind === 'image' || (d.kind === 'tga' && d.previewStatus))) return true;
  return name.value === 'ui_preview' || name.value === 'texture_preview';
});
const categoryIcon = computed<IconName>(() => {
  const n = name.value;
  if (isVisual.value) return 'eye';
  if (n.startsWith('mcp_') || n.startsWith('web_') || n.startsWith('external_')) return 'link';
  if (/^(project_search|project_files|index_search|resource_list|find_tools|script_api|molang_api|compatibility_check)$/.test(n)) return 'search';
  if (/^(project_read|attachment_read|item_read|document_inspect|inspector|package_inspect)$/.test(n)) return 'file';
  if (/^(run_command|terminal_status|project_validate|project_export|script_check|molang_check|diagnostic_summary)$/.test(n)) return 'sliders';
  if (/(edit|create|save|diff|move|delete|organize|change|apply|configure|register|import)/.test(n)) return 'code';
  return 'layers';
});
const mediaBadge = computed(() => {
  if (mcpImageCount.value > 0) {
    const firstImg = mcpMedia.value.find(f => f.width && f.height);
    if (mcpImageCount.value === 1 && firstImg) return `${firstImg.width}×${firstImg.height}`;
    return t('agent.pictureCount', { count: mcpImageCount.value });
  }
  const d = data.value;
  if (d && (d.kind === 'image' || (d.kind === 'tga' && d.previewStatus)) && d.width && d.height) {
    return `${d.width}×${d.height}`;
  }
  if (mcpMedia.value.length > 0) {
    const first = mcpMedia.value[0]!;
    const kb = Math.max(1, Math.ceil(Number(first.bytes) / 1024));
    return mcpMedia.value.length === 1 ? `${kb} KiB` : `${mcpMedia.value.length} files`;
  }
  return '';
});

const hasInput = computed(() => Object.keys(props.outcome.call.input ?? {}).length > 0);
const inputJson = computed(() => JSON.stringify(props.outcome.call.input, null, 2));
const outputJson = computed(() => {
  const result=props.outcome.result;
  const value=result.ok?result.value:result;
  if(props.outcome.call.name.startsWith('mcp_')&&value&&typeof value==='object'&&'mcpDocumentation' in value){
    const {mcpDocumentation: _internal,...output}=value;
    return JSON.stringify(output,null,2);
  }
  return JSON.stringify(value,null,2);
});

const hasPrimaryCode = computed(() => {
  if (mcpMedia.value.length > 0) return true;
  if (!data.value) return false;
  if (name.value === 'project_read' || (name.value === 'external_audit' && data.value.action === 'read')) return true;
  if (name.value === 'run_command' || name.value === 'terminal_status') return !!(data.value.stdout || data.value.stderr || diagnostic.value || (data.value.output as FileRead[] | undefined)?.length);
  if (name.value === 'project_diff') return !!(data.value.removed || data.value.inserted);
  if (name.value === 'web_fetch') return !!data.value.markdown;
  return false;
});

function langOf(path?: unknown) {
  if (typeof path !== 'string') return '';
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  const map: Record<string, string> = {
    json: 'json', jsonc: 'json', json5: 'json',
    ts: 'typescript', mts: 'typescript', cts: 'typescript',
    js: 'javascript', mjs: 'javascript', cjs: 'javascript',
    mcfunction: 'mcfunction', molang: 'molang',
    md: 'markdown', css: 'css', html: 'xml', xml: 'xml',
    yml: 'yaml', yaml: 'yaml', py: 'python',
    sh: 'bash', bash: 'bash', ps1: 'powershell',
    glsl: 'glsl', frag: 'glsl', vert: 'glsl',
    cpp: 'cpp', h: 'cpp', cs: 'csharp', java: 'java', sql: 'sql',
  };
  return map[ext] ?? '';
}

function diffBlock(removed?: string, inserted?: string) {
  const parts: string[] = [];
  if (removed) parts.push(...removed.split('\n').map(l => '- ' + l));
  if (inserted) parts.push(...inserted.split('\n').map(l => '+ ' + l));
  return parts.join('\n');
}

const brief = computed(() => {
  const r = props.outcome.result;
  const d = data.value;
  if (!r.ok) return errorLabel.value;
  if (!d) return '';
  if (name.value === 'workspace_status' && d.name) return `${d.name}${d.target ? ' / ' + d.target : ''}`;
  if ((name.value === 'project_files' || (name.value === 'external_audit' && d.action === 'list')) && totals.value) return t('agent.fileTotals', totals.value);
  if (name.value === 'project_read' || (name.value === 'external_audit' && d.action === 'read')) {
    const files = d.files as FileRead[] | undefined;
    if (files?.length) return files.length === 1 ? files[0]!.path : `${files[0]!.path} (+${files.length - 1})`;
    if (d.path) return String(d.path);
  }
  if (name.value === 'run_command' || name.value === 'terminal_status') {
    if (d.background) return `${t('agent.jobBackground')} · ${d.id}`;
    if (d.state === 'running') return t('agent.jobActive');
    if (d.error) return label(String(d.error));
    return `${t('agent.exitCode')} ${d.exitCode ?? '—'}${d.durationMs !== undefined ? ` · ${d.durationMs} ${t('agent.ms')}` : ''}`;
  }
  if (mcpMedia.value.length > 0) {
    const names = mcpMedia.value.map(f => String(f.name ?? '')).filter(Boolean);
    if (names.length === 1) return names[0]!;
    if (names.length > 1) return `${names[0]} (+${names.length - 1})`;
  }
  if (d.path) return String(d.path);
  if (d.name && (d.kind === 'image' || d.kind === 'tga')) return String(d.name);
  if (d.identifier) return String(d.identifier);
  if (d.resource) return String(d.resource);
  if (d.title) return String(d.title);
  if (d.query) return String(d.query);
  if (d.url) return String(d.url);
  const input = props.outcome.call.input;
  if (typeof input.path === 'string') return input.path;
  if (typeof input.query === 'string') return input.query;
  return '';
});

function folderCommand(path: string) {
  const { include, exclude, query } = props.outcome.call.input;
  const external = name.value === 'external_audit';
  return (external ? '/external-audit ' : '/files ') + JSON.stringify({
    ...(external ? { action: 'list' } : {}), directory: path, tree: true,
    ...(typeof include === 'string' && !include.includes('/') ? { include } : {}), exclude, query,
  });
}

const nextPage = computed(() => {
  const row = data.value;
  if (!row || typeof row.next !== 'number') return;
  const route: Record<string, string> = {
    workspace_status: 'workspace', project_read: 'read-file', project_search: 'grep',
    project_files: 'files', index_search: 'search', external_audit: 'external-audit', script_lsp: 'script-lsp',
  };
  if (!Object.hasOwn(route, name.value)) return;
  const input = { ...props.outcome.call.input, offset: row.next, snapshot: row.snapshot };
  if (name.value === 'project_read' || row.action === 'read') {
    Reflect.deleteProperty(input, 'startLine');
    Reflect.deleteProperty(input, 'endLine');
  }
  return '/' + route[name.value] + ' ' + JSON.stringify(input);
});
</script>

<template>
  <details
    class="result trace-step trace-tool"
    :class="{ 'is-visual': isVisual, 'is-error': !ok, 'has-media': mcpMedia.length > 0 }"
    :open="defaultOpen || undefined"
    @toggle="expanded = ($event.target as HTMLDetailsElement).open"
  >
    <summary class="trace-summary" :title="brief ? `${toolName(name)} · ${brief}` : toolName(name)">
      <span class="trace-node" :class="{ ok, fail: !ok }" aria-hidden="true">
        <LIcon :name="ok ? 'check' : 'alert'" class="trace-status" />
      </span>
      <LIcon :name="categoryIcon" class="trace-kind-icon" />
      <span class="trace-title">{{ toolName(name) }}</span>
      <span v-if="brief" class="trace-brief">{{ brief }}</span>
      <span v-if="mediaBadge" class="trace-pill" :class="{ visual: isVisual }">{{ mediaBadge }}</span>
      <LIcon name="chevronRight" class="trace-chevron" />
    </summary>
    <div v-if="expanded" class="trace-body">
      <div v-if="mcpMedia.length && agent && thread" class="trace-media">
        <McpMedia
          v-for="file in mcpMedia"
          :key="`${outcome.operation}/${file.slot}`"
          :agent="agent"
          :thread="thread"
          :outcome="outcome"
          :file="file"
        />
      </div>
      <ReplyCode v-if="hasInput && !hasPrimaryCode" :text="inputJson" language="json" :label="t('agent.toolRequest')" />
      <div v-if="!outcome.result.ok" class="trace-error">
        <span>{{ errorLabel }}</span>
        <span v-if="advice"> {{ advice }}</span>
        <small v-if="outcome.result.repair">{{ t('agent.recoveryTool') }}: {{ toolName(outcome.result.repair.tool) }}</small>
        <small v-if="outcome.result.action">{{ label('recovery.'+outcome.result.action) }}</small>
      </div>
      <template v-else-if="data">
        <span v-if="data.incomplete">{{ t('agent.partialScan') }}</span>
        <span v-if="data.verified === false">{{ t(data.issue==='not_ready' && diagnostic===null ? 'agent.diagnosticsPending' : 'agent.verification_failed') }}</span>
        <small v-if="name === 'external_audit' || name === 'external_assets'">{{ t('agent.referenceLabel') }} / {{ data.folder }}</small>
        <template v-if="name === 'project_diff'">
          <span v-if="!data.changed">{{ data.path }} · {{ t('agent.noDiff') }}</span>
          <ReplyCode v-if="data.removed || data.inserted" :text="diffBlock(String(data.removed ?? ''), String(data.inserted ?? ''))" language="diff" :label="String(data.path)" />
          <small v-if="data.truncated">{{ t('agent.truncatedOutput') }}</small>
        </template>
        <template v-else-if="name === 'web_search'">
          <span v-if="data.issue">{{ label(String(data.issue)) }}</span>
          <div v-for="hit in data.results as WebHit[]" :key="hit.url">
            <b>{{ hit.title }}</b> <code>{{ hit.url }}</code><p>{{ hit.snippet }}</p>
          </div>
        </template>
        <template v-else-if="name === 'web_fetch'">
          <div><b>{{ data.title }}</b> <code>{{ data.url }}</code></div>
          <span v-if="data.issue">{{ label(String(data.issue)) }}</span>
          <ReplyCode v-if="data.markdown" :text="String(data.markdown)" language="markdown" :label="String(data.title || data.url || 'markdown')" />
          <small v-if="data.next">{{ t('agent.truncatedOutput') }}</small>
        </template>
        <template v-else-if="name === 'run_command' && data.background"><small>{{ t('agent.jobBackground') }} / {{ data.id }}</small></template>
        <template v-else-if="name === 'run_command' || name === 'terminal_status'">
          <b v-if="data.state === 'running'">{{ t('agent.jobActive') }}</b>
          <b v-else-if="data.error">{{ label(String(data.error)) }}</b>
          <b v-else>{{ t('agent.exitCode') }} / {{ data.exitCode ?? '—' }} / {{ data.durationMs }} {{ t('agent.ms') }}</b>
          <span v-if="data.timedOut">{{ t('agent.timeout') }}</span>
          <span v-if="data.truncated">{{ t('agent.truncatedOutput') }}</span>
          <ReplyCode v-if="data.stdout" :text="String(data.stdout)" language="bash" :label="t('agent.toolStdout')" />
          <ReplyCode v-if="data.stderr" :text="String(data.stderr)" language="bash" :label="t('agent.toolStderr')" />
          <ReplyCode v-if="diagnostic" :text="JSON.stringify(diagnostic, null, 2)" language="json" :label="t('agent.toolDiagnostics')" />
          <ReplyCode v-for="file in data.output as FileRead[]" :key="file.path" :text="file.text ?? ''" :language="langOf(file.path)" :label="file.path" />
        </template>
        <template v-else-if="data.kind === 'image' || data.kind === 'tga' && data.previewStatus">
          <b>{{ data.path || data.name }}</b>
          <span v-if="data.imageIndex"> / {{ t('agent.imageIndex', { count: Number(data.imageIndex) }) }}</span>
          <span v-if="data.width"> / {{ data.width }} × {{ data.height }}</span>
          <span v-if="data.previewWidth && (data.previewWidth !== data.width || data.previewHeight !== data.height)"> → {{ data.previewWidth }} × {{ data.previewHeight }}</span>
          <small v-if="data.previewStatus && data.previewStatus !== 'available'"> / {{ t(data.previewStatus==='model_unsupported'?'agent.visualUnsupported':data.previewStatus==='decode_limit'?'agent.visualLimit':'agent.visualInvalid') }}</small>
        </template>
        <template v-else-if="name === 'external_assets'">
          <span>{{ externalEntries?.length ?? 0 }} / {{ data.total }}</span>
          <div v-for="entry in externalEntries" :key="entry.path">{{ entry.path }} / {{ entry.kind }}</div>
        </template>
        <template v-else-if="name === 'project_overview'">
          <b>{{ t('agent.edition') }} {{ data.target }}</b>
          <div>{{ t('agent.itemRoot') }} / {{ data.items }}　 {{ t('agent.modelRoot') }} / {{ data.models }}</div>
        </template>
        <template v-else-if="name === 'workspace_status'">
          <b>{{ data.name }} / {{ data.target }}</b>
          <details v-if="data.worldPackCount">
            <summary>{{ t('native.worldExtractSource') }} / {{ data.worldPackCount }}</summary>
            <div v-for="p in data.worldPacks as WorldPack[]" :key="p.id">
              {{ t(p.role === 'behavior' ? 'native.outBp' : 'native.outRp') }} {{ p.version }} / <code>{{ p.id }}</code>
              <div v-if="p.partner">↔ <code>{{ p.partner }}</code></div>
            </div>
            <button class="continue-page" v-if="typeof data.nextPack === 'number'" :disabled="disabled || draftOccupied"
              @click="emit('draft', '/workspace ' + JSON.stringify({ ...outcome.call.input, packOffset: data.nextPack, snapshot: data.snapshot }))">{{ t('agent.readNext') }} →</button>
          </details>
          <div v-for="d in data.documents as Open[]" :key="d.path">{{ d.dirty ? '● ' : '' }}{{ d.path }} / {{ t('agent.revision', { count: d.revision }) }}</div>
        </template>
        <template v-else-if="name === 'document_inspect'">
          <b>{{ data.path }} / {{ data.format ?? data.kind }}</b>
          <div v-if="diagnostic">{{ diagnostic.errors }} {{ t('agent.errors') }} / {{ diagnostic.warnings }} {{ t('agent.warnings') }}</div>
          <div v-else>{{ t('agent.noDiagnostics') }}</div>
        </template>
        <template v-else-if="name === 'project_search' || name === 'external_audit' && data.action === 'search'">
          <small>{{ t('agent.hitScanned', { count: Number(data.scanned) }) }}
            <template v-if="data.mode === 'count'"> / {{ t('agent.matchCount', { count: Number(data.occurrences) }) }}</template>
          </small>
          <span v-if="!(data.matches as Match[]).length && data.next === null">{{ t('agent.none') }}</span>
          <div v-for="(hit, i) in data.matches as Match[]" :key="i" class="match">
            <button v-if="name === 'project_search'" type="button" class="source-link" :disabled="disabled"
              :title="t('agent.openSource')" @click="emit('reveal', hit.resourceId ?? hit.path, hit.line, hit.column, hit.matchLength)">{{ hit.dirty ? '● ' : '' }}{{ hit.path }}</button>
            <code v-else>{{ hit.path }}</code>
            <span v-if="hit.count"> / {{ t('agent.hitLines', { count: hit.lines! }) }} / {{ t('agent.matchCount', { count: hit.count }) }}</span>
            <span v-else> / {{ hit.line }}:{{ hit.column }}</span>
            <pre v-if="hit.text && hit.highlight !== undefined && hit.matchLength">{{ hit.text.slice(0, hit.highlight) }}<mark>{{ hit.text.slice(hit.highlight, hit.highlight + hit.matchLength) }}</mark>{{ hit.text.slice(hit.highlight + hit.matchLength) }}</pre>
            <pre v-else-if="hit.text">{{ hit.text }}</pre>
          </div>
        </template>
        <MoveFiles v-else-if="name === 'resource_move' || name === 'resource_move_preview'" :data="data" />
        <template v-else-if="name === 'resource_organize'">
          <b>{{ t('agent.destinationFolder') }} / {{ data.virtualFolder || '.' }}</b>
          <div v-for="entry in data.resources as Hit[]" :key="entry.resourceId">{{ entry.path }}</div>
        </template>
        <template v-else-if="name === 'resource_delete_preview' || name === 'resource_delete'">
          <DeletionFiles :data="data" />
          <span v-if="data.issue">{{ label(String(data.issue)) }}</span>
        </template>
        <template v-else-if="name === 'resource_references'">
          <b>{{ data.path }} / {{ data.count }}</b>
          <div v-for="(d, i) in (data.users ?? data.dependencies ?? data.mappings) as Relation[]" :key="i">{{ d.draft ? '● ' : '' }}{{ d.path ?? d.id }} / {{ d.field ?? d.id }}</div>
          <div v-for="(d, i) in data.assembly as Assembly[]" :key="i">{{ d.from }} → {{ d.id }} / {{ d.name }} {{ d.status }}</div>
        </template>
        <template v-else-if="(name === 'project_files' || name === 'external_audit' && data.action === 'list') && totals">
          <b>{{ t('agent.fileTotals', totals) }}</b>
          <div v-for="(file, i) in data.paths as string[]" :key="file" class="path-row">
            <LIcon :name="file.endsWith('/') ? 'folder' : 'file'" />
            <button v-if="name === 'project_files' && projectText(file)" type="button" class="source-link" :disabled="disabled"
              :title="t('agent.openSource')" @click="emit('reveal', resourceIds?.[i] ?? file)">{{ file }}</button>
            <button v-else-if="file.endsWith('/')" type="button" class="source-link" :disabled="disabled || draftOccupied"
              :title="t('agent.enterFolder')" @click="emit('draft', folderCommand(file))">{{ file }}</button>
            <code v-else>{{ file }}</code>
            <span v-if="file.endsWith('/') && data.descendants">{{ (data.descendants as number[])[i] }}</span>
          </div>
        </template>
        <template v-else-if="name === 'resource_list'">
          <div v-for="file in data.resources as string[]" :key="file">{{ file }}</div>
          <span v-if="!data.count">{{ t('agent.none') }}</span>
        </template>
        <template v-else-if="name === 'index_search'">
          <div v-for="(e, i) in data.entries as Hit[]" :key="i">{{ e.label }} / {{ e.identifier || e.kind }}
            <button v-if="e.path && projectText(e.path)" type="button" class="source-link" :disabled="disabled"
              :title="t('agent.openSource')" @click="emit('reveal', e.resourceId ?? e.path)">{{ e.path }}</button>
            <code v-else-if="e.path">{{ e.path }}</code>
          </div>
          <span v-if="!data.count">{{ t('agent.none') }}</span>
        </template>
        <template v-else-if="name === 'texture_preview' || name === 'texture_register'">
          <b v-if="binding">{{ binding.key }} → {{ binding.path }}</b>
          <div>{{ data.path }}</div>
        </template>
        <template v-else-if="name === 'package_inspect'">
          <b>{{ data.source }} / {{ data.count }}</b>
          <div v-for="entry in (data.choices as unknown as ArchiveChoice[])" :key="entry.choice">
            <small>#{{ entry.choice }} {{ entry.matchedVersion }}</small>
            <ArchiveContents :entry="entry" />
          </div>
          <small v-if="data.next">{{ t('agent.truncatedOutput') }}</small>
        </template>
        <template v-else-if="name === 'package_import'">
          <b>{{ data.name }} / {{ data.version }}</b>
          <div v-if="data.verified">{{ t(data.registered ? 'agent.packageDone' : 'agent.packageUnlisted') }}</div>
          <ArchiveContents :entry="data.entry as unknown as ArchiveChoice" :target="String(data.version)" />
        </template>
        <template v-else-if="name === 'project_validate' || name === 'project_export'">
          <b v-if="data.exported && data.verified">{{ t('agent.exported') }}</b>
          <div v-if="data.extension">{{ data.target }} / {{ data.extension }} / {{ data.bytes }} B</div>
          <div v-for="row in comparison" :key="row.target">
            {{ row.target }} / {{ t('native.compareRow', { errors: row.errors, warnings: row.warnings }) }}
            <span v-if="row.extension"> / .{{ row.extension }} / {{ row.bytes }} B</span>
          </div>
          <PackageContents :parts="data.contents" />
          <div>{{ t('agent.diskScope') }}</div>
          <div v-if="diagnostic">{{ diagnostic.errors }} {{ t('agent.errors') }} / {{ t('native.warningCount', { count: diagnostic.warnings }) }}</div>
          <div v-for="(issue, i) of diagnostic?.issues" :key="i">{{ t(issue.level === 'error' ? 'native.issueError' : 'native.issueWarning') }} / {{ issue.path }} {{ issue.pointer || issue.line }} / {{ issue.message }}</div>
          <div v-if="diagnostic?.issues && diagnostic.issues.length < diagnostic.warnings + diagnostic.errors">{{ t('native.warningExamples', { count: diagnostic.issues.length }) }}</div>
          <div v-if="data.issue">{{ data.issue }}</div>
        </template>
        <template v-else-if="name === 'project_read' || name === 'external_audit' && data.action === 'read'">
          <ReplyCode v-for="file in data.files as FileRead[]" :key="file.path" :text="file.text ?? ''" :language="langOf(file.path)" :label="file.path" />
          <template v-if="data.text !== undefined">
            <small v-if="data.startLine">{{ t('agent.lineRange', { start: Number(data.startLine), end: Number(data.endLine) }) }}</small>
            <code v-if="data.pointer">{{ data.pointer }}</code>
            <ReplyCode :text="String(data.text)" :language="langOf(data.path)" :label="String(data.path || t('agent.toolOutput'))" />
          </template>
        </template>
        <template v-else-if="name === 'script_api'">
          <b>{{ data.module }} / {{ data.version }}</b>
          <div v-for="group of data.results as ApiGroup[]" :key="group.query">
            <b>{{ group.query }} / {{ group.count }}</b>
            <div v-for="m of group.matches" :key="m.line">{{ m.owner }} <code>{{ m.signature }}</code></div>
          </div>
          <div v-for="m of data.matches as ApiHit[]" :key="m.line">{{ m.owner }} <code>{{ m.signature }}</code></div>
        </template>
        <template v-else-if="name === 'compatibility_check'">
          <b>{{ data.target }} {{ data.format && data.format !== data.target ? ' / ' + data.format : '' }}</b>
          <div v-if="data.status === 'limited'">{{ t('agent.compatibilityPause') }}</div>
          <template v-else-if="!checks">
            <div>{{ data.name ?? outcome.call.input.name }} {{ data.apiVersion }} / {{ data.status }}</div>
            <div v-if="data.reason">{{ data.reason }}</div>
            <div v-if="data.available">{{ (data.available as string[]).join(', ') }}</div>
            <ReplyCode v-if="data.schema" :text="JSON.stringify(data.schema, null, 2)" language="json" :label="t('agent.componentSchema')" />
            <code v-if="data.candidates">{{ (data.candidates as string[]).join(', ') }}</code>
          </template>
          <div v-for="c in checks" :key="c.name">
            <b>{{ c.name }}</b> {{ c.apiVersion }} / {{ c.status }} {{ c.reason }}
            <div v-if="c.available">{{ c.available.join(', ') }}</div>
            <code v-if="c.candidates">{{ c.candidates.join(', ') }}</code>
          </div>
        </template>
        <template v-else-if="/^(script|content|document|translation|molang|subpack)_/.test(name)">
          <div v-if="data.subpack || data.folder">{{ t('native.subpackWhere', { folder: String(data.subpack ?? data.folder), file: String(data.base ?? data.source ?? '') }) }}</div>
          <b>{{ data.path ?? data.resource ?? data.target }}</b>
          <template v-if="name === 'molang_api' || name === 'script_lsp'">
            <div v-for="tip in data.syntax as string[]" :key="tip">{{ tip }}</div>
            <div v-for="(m, i) in hits" :key="i">
              <button v-if="m.path && name === 'script_lsp'" type="button" class="source-link" :disabled="disabled"
                :title="t('agent.openSource')" @click="emit('reveal', m.resourceId ?? m.path, m.line, m.column)">{{ m.path }} / {{ m.line }}:{{ m.column }} {{ m.kind }} {{ m.replacement }}</button>
              <code>{{ m.signature || m.label || m.name }}</code>
              <div v-if="m.description">{{ m.description }}</div>
              <div v-if="m.reason">{{ m.reason }}</div>
              <code v-if="m.candidates">{{ m.candidates.join(', ') }}</code>
            </div>
            <div v-if="data.count === 0 || data.found === false">{{ t('agent.none') }}</div>
            <ReplyCode v-if="data.hover" :text="String(data.hover)" language="typescript" label="hover" />
            <ReplyCode v-for="(example, key) of data.examples as Record<string, string>" :key="key" :text="example" language="molang" :label="String(key)" />
          </template>
          <div v-if="data.expressions !== undefined">{{ t('agent.molangCount', { count: Number(data.expressions) }) }}</div>
          <div v-if="data.evaluated">{{ t('agent.molangValue') }} / {{ data.value }}</div>
          <div v-if="data.evaluated === false">{{ t('agent.molangPreviewMissing') }}</div>
          <div v-if="data.candidatesForSymbol">{{ (data.candidatesForSymbol as string[]).join(', ') }}</div>
          <div v-if="data.entry">{{ data.entry }}</div>
          <div v-else-if="name === 'script_check'">{{ t('agent.scriptIdle') }}</div>
          <div v-if="candidates?.length">{{ t('agent.scriptCandidate') }}</div>
          <div v-for="m in candidates" :key="m.name">{{ m.name }} / {{ m.version }}</div>
          <div v-for="m in data.modules as ScriptModule[]" :key="m.name">
            {{ m.name }} / {{ m.version }}<span v-if="m.proposed"> / {{ t('agent.scriptProposed') }}</span>
          </div>
          <div v-if="diagnostic">{{ diagnostic.errors }} {{ t('agent.errors') }} / {{ diagnostic.warnings }} {{ t('agent.warnings') }}</div>
          <div v-for="(issue, i) of diagnostic?.issues" :key="i">{{ issue.path }} {{ issue.pointer }} {{ issue.line }}{{ issue.column ? ':' + issue.column : '' }} / {{ issue.code }} {{ issue.message }}</div>
          <div v-if="data.issue">{{ data.issue }}</div>
          <ReplyCode v-if="diff?.removed || diff?.inserted" :text="diffBlock(diff?.removed, diff?.inserted)" language="diff" :label="String(data.path ?? 'diff')" />
          <div v-for="file of data.files as NativeFile[]" :key="file.path">
            <div>{{ file.path }} / {{ file.bytes }} B</div>
            <template v-for="change in file.patches" :key="change.pointer">
              <ReplyCode :text="diffBlock(change.removed, change.inserted)" language="diff" :label="`${file.path} · ${change.pointer}`" />
            </template>
            <ReplyCode v-if="file.edit?.removed || file.edit?.inserted" :text="diffBlock(file.edit?.removed, file.edit?.inserted)" language="diff" :label="file.path" />
          </div>
        </template>
        <template v-else-if="name === 'texture_import'">{{ data.path }}</template>
        <template v-else-if="['item_preview', 'item_create_preview', 'item_edit', 'item_create', 'item_save'].includes(name)">
          <b>{{ data.identifier ?? data.resource }}</b>
          <div v-if="data.saved">{{ t('agent.savedItem') }} / {{ data.path ?? data.resource }}</div>
          <div v-if="binding">{{ binding.key }} → {{ binding.path }}</div>
          <div v-if="data.stack">{{ t('agent.stack') }} / {{ data.stack }}</div>
          <div v-for="file in data.companions as Companion[]" :key="file.path">{{ file.path }}</div>
          <div v-if="diagnostic">{{ diagnostic.errors }} {{ t('agent.errors') }} / {{ diagnostic.warnings }} {{ t('agent.warnings') }}</div>
          <div v-for="change in data.changes as Change[]" :key="change.path">
            {{ change.path }} / {{ JSON.stringify(change.from) }} → {{ JSON.stringify(change.to) }}
          </div>
        </template>
        <template v-else-if="name === 'item_read' || name === 'stack_verify' || name === 'stack_change'">
          <div>{{ data.id || data.resource }}</div>
          {{ t('agent.stack') }} / <b>{{ data.stack }}</b>　{{ t('agent.revision', { count: Number(data.revision) }) }}
        </template>
        <template v-else-if="name === 'stack_preview'">
          {{ t('agent.stack') }}　{{ data.from }} → <b>{{ data.to }}</b>
        </template>
        <template v-else-if="name === 'inspector'">
          {{ data.label }} / {{ data.identifier === data.label ? data.kind : data.identifier || data.kind }}　{{ t('agent.revision', { count: Number(data.revision) }) }}
        </template>
        <template v-else-if="name === 'diagnostic_summary'">
          {{ t('agent.revision', { count: Number(data.revision) }) }} / {{ data.errors }} {{ t('agent.errors') }} / {{ data.warnings }} {{ t('agent.warnings') }}
        </template>
        <button class="continue-page" v-if="nextPage" :disabled="disabled || draftOccupied" @click="emit('draft', nextPage)">{{ t('agent.readNext') }} →</button>
        <template v-if="data.saved === false && name !== 'stack_preview'">
          <div class="done">{{ data.changed ? t('agent.changed') : t('agent.unchanged') }}</div>
        </template>
      </template>

      <div v-if="hasPrimaryCode" class="trace-sub-group">
        <details v-if="hasInput" class="trace-sub" @toggle="reqOpen = ($event.target as HTMLDetailsElement).open">
          <summary><LIcon name="chevronRight" class="sub-chevron" />{{ t('agent.toolRequest') }}</summary>
          <ReplyCode v-if="reqOpen" :text="inputJson" language="json" :label="t('agent.toolRequest')" />
        </details>
        <details class="trace-sub" @toggle="rawOpen = ($event.target as HTMLDetailsElement).open">
          <summary><LIcon name="chevronRight" class="sub-chevron" />{{ t('agent.toolRawJson') }}</summary>
          <ReplyCode v-if="rawOpen" :text="outputJson" language="json" :label="t('agent.toolOutput')" />
        </details>
      </div>
      <ReplyCode v-else :text="outputJson" language="json" :label="t('agent.toolOutput')" />
    </div>
  </details>
</template>

<style scoped>
.continue-page{background:none;border:none;cursor:pointer;font-size:11px;color:var(--l-accent);padding:4px 0}
.continue-page:disabled{opacity:.55;cursor:default}
.path-row{display:flex;align-items:center;gap:5px;padding-block:2px}
.path-row :deep(svg){width:13px;height:13px;flex:none;color:var(--muted)}
.path-row code{flex:1;min-width:0;overflow-wrap:anywhere}
.match pre{margin:2px 0 5px;overflow-wrap:anywhere;font:11px/1.55 var(--l-mono);white-space:pre-wrap;max-height:180px;overflow:auto;background:var(--l-bg);padding:6px;border-radius:4px;border:1px solid var(--l-line)}
.match mark{color:inherit;background:color-mix(in srgb,var(--l-accent) 32%,transparent);border-radius:2px}
.source-link{display:inline-block;max-width:100%;padding:0;border:none;text-align:left;background:none;color:var(--l-accent);cursor:pointer;font:11px/1.6 var(--l-mono);overflow-wrap:anywhere}
.source-link:hover{text-decoration:underline}
.source-link:disabled{color:var(--l-text-2);text-decoration:none;cursor:default}
.path-row .source-link{flex:1;min-width:0}

.trace-error {
  color: var(--l-danger);
  font-size: 12px;
  padding: 5px 8px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--l-danger) 8%, transparent);
  border: 1px solid color-mix(in srgb, var(--l-danger) 24%, transparent);
}
.trace-media {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}
.trace-sub-group {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin-top: 2px;
}
.trace-sub > summary {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  color: var(--muted);
  cursor: pointer;
  user-select: none;
  list-style: none;
  padding: 1px 4px;
  border-radius: 4px;
  transition: color 130ms var(--l-ease), background-color 130ms var(--l-ease);
}
.trace-sub > summary::-webkit-details-marker {
  display: none;
}
.trace-sub > summary:hover {
  color: var(--l-text);
  background: var(--wash);
}
.trace-sub .sub-chevron {
  width: 11px;
  height: 11px;
  opacity: 0.7;
  transition: transform 170ms var(--ml-spring, cubic-bezier(0.16, 1, 0.3, 1));
}
.trace-sub[open] > summary .sub-chevron {
  transform: rotate(90deg);
}
.done {
  color: var(--l-accent);
}
</style>
