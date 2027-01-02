import { computed, markRaw, watch, onBeforeUnmount, reactive, ref, shallowReactive, shallowRef, toRaw, type Raw } from 'vue';
import type { AgentCommit as Commit } from '../../electron/api';
import type { Entry } from '../../electron/platforms/bedrock/bedrock';
import { packageCommand, packageFileName } from '../../electron/platforms/bedrock/agent/content';
import type {
  Attachment,
  Activity,
  DocumentList,
  Info,
  LiveDocument,
  Message,
  Mode,
  Request,
  Thread,
} from '../../electron/agent/protocol';
import {diagnosticWaitMs,profileAvailable} from '../../electron/agent/protocol';
import type { Decision, Outcome, Permission, Review, Turn } from '../../electron/agent/core/protocol';
import type { Document, useDocuments } from '../editor/documents';
import {uiBitmap} from '../editor/native/uiImages';
import type { Item } from '../editor/items';
import { t } from '../../electron/i18n';
import { projectText, publicName, textLimit } from '../../electron/platforms/bedrock/agent/content';
import { compose } from '../../electron/agent/composer';
import { canResume } from '../../electron/agent/core/protocol';
import { effortLevels, type Effort } from '../../electron/agent/providers/effort';
import { useThreadLog } from './threadLog';
import { Dictation, microphone, type CaptureState } from './capture';

type Docs = ReturnType<typeof useDocuments>;
type Draft = { draft: string; files: Attachment[]; excluded: string; error: string; mode: Mode; at: number };
type ViewThread = Omit<Thread, 'status'> & { status: Thread['status'] | 'draft' };
type Context = () => {
  entry?: Entry; item?: Item; image?: string; locked: boolean; inspected?: Entry;
  iconPath?: string;
  semantic?: LiveDocument['semantic'];
  pending?: DocumentList['pending'];
  deletionBusy?: boolean;
  inspectedHash?: string;
  thumbnail(path: string, geometry: string | undefined, signal: AbortSignal): Promise<string | undefined>;
};
export type Agent = ReturnType<typeof useAgent>;

export function useAgent(session: string, docs: Docs, context: Context, settings: () => void, refreshResources?:()=>Promise<void>,
  finishDeletion:(paths:Set<string>)=>Promise<void> = docs.closeDeleted) {
  const thread = ref<string>(crypto.randomUUID()),
    history = ref(false),
    draft = ref(''),
    error = ref('');
  const log = useThreadLog(session, thread, error);
  const ready = ref(false),
    docked = ref(false),
    excluded = ref(''),
    thumbnail = ref(''),
    attachments = ref<Attachment[]>([]),
    mode = ref<Mode>('react'),
    // Scoped to this open project. History cannot silently restore elevated access.
    permission = ref<Permission>('autoReview');
  const info = ref<Info>(),
    exportingHistory = ref(false),
    historyExported = ref<{path:string;messages:number}>(),
    selectingModel = ref(false),
    partial = ref(''),
    capture = ref<CaptureState>('idle');
  // The main-process preference is the only default for new requests.
  // Existing messages/resumes retain their own immutable profile binding.
  const profile = computed(()=>info.value?.profiles.find(p=>p.id===info.value?.selectedProfile&&profileAvailable(p))?.id ?? '');
  const levels = shallowRef(new Float32Array(160));
  let take = '';

  function createRun(permission: Permission) {
    const review = shallowRef<Review>();
    const entered = new Set<string>();
    const activity=shallowRef<Activity>();
    const results = shallowRef<Outcome[]>([]);
    const live = reactive({
      thread: '',
      key: '',
      goal: '',
      names: [] as string[],
      reference: '',
      mode: 'react' as Mode,
      profile: '',
      at: 0,
      turns: [] as (Omit<Turn, 'outcomes'> & { outcomes: Raw<Outcome>[]; thinkingStarted?: number; thinkingDone?: boolean })[],
      streaming: false,
      thinking: false,
      retry: '', waitMs: 0,
      tools: [] as string[],
      done: 0,
      plan: [] as string[],
      id: '',
    });
    // Keep separate model calls separate, even when a tool interrupts a code fence.
    // Show the first safe delta immediately, then batch bursts before triggering Vue.
    let pendingText = '', pendingThinking = '', timer: number | undefined;
    function flushText() {
      window.clearTimeout(timer);
      timer = undefined;
      const turn = live.turns.at(-1);
      if (turn && pendingThinking) turn.thinking = (turn.thinking ?? '') + pendingThinking;
      if (turn && pendingText) turn.text += pendingText;
      pendingThinking = '';
      pendingText = '';
    }
    function finishThinking() {
      flushText();
      const turn = live.turns.at(-1);
      if (turn && turn.thinkingStarted && !turn.thinkingDone) {
        turn.thinkingMs = Math.max(0, Date.now() - turn.thinkingStarted);
        turn.thinkingDone = true;
      }
      live.thinking = false;
    }
    function appendThinking(text: string) {
      const turn = live.turns.at(-1);
      if (!turn || !live.streaming) return;
      live.thinking = true;
      if (!turn.thinkingStarted) turn.thinkingStarted = Date.now();
      if (!turn.thinking) { turn.thinking = text; return; }
      pendingThinking += text;
      timer ??= window.setTimeout(flushText, 32);
    }
    function appendText(text: string) {
      const turn = live.turns.at(-1);
      if (!turn || !live.streaming) return;
      if (live.thinking) finishThinking();
      if (!turn.text) { turn.text = text; return; }
      pendingText += text;
      timer ??= window.setTimeout(flushText, 32);
    }
    return { permission, stopped: false, live, review, entered, activity, results, finishThinking, appendThinking, appendText };
  }
  const runs = shallowReactive(new Map<string, ReturnType<typeof createRun>>());
  const idle = createRun('readOnly');
  const currentRun = computed(() => runs.get(thread.value));
  const busy = computed(() => runs.size > 0);
  const running = computed(() => !!currentRun.value);
  const live = computed(() => (currentRun.value ?? idle).live);
  const review = computed(() => currentRun.value?.review.value);
  const activity = computed(() => currentRun.value?.activity.value);
  const results = computed(() => (currentRun.value ?? idle).results.value);
  const background = computed(() => {
    const others = [...runs.values()].filter(r => r.live.thread !== thread.value);
    const run = others.find(r => r.review.value) ?? others[0];
    return run && { thread: run.live.thread, goal: run.live.goal, waiting: !!run.review.value };
  });
  const rowKeys = new WeakMap<Message, string>();
  function arrive(key: string, side: string) {
    const run = currentRun.value;
    if (!run || key !== run.live.key || run.entered.has(side)) return false;
    run.entered.add(side);
    return true;
  }
  const drafts = shallowReactive(new Map<string, Draft>());
  const threads = computed<ViewThread[]>(() => {
    const list: ViewThread[] = [...log.threads.value];
    for (const [id, saved] of drafts) {
      if ((!saved.draft && !saved.files.length) || list.some(t => t.thread === id)) continue;
      list.push({
        thread: id, title: saved.draft.trim().slice(0, 240) || saved.files[0]?.name || '', preview: '',
        at: saved.at, mode: saved.mode, profile: profile.value, status: 'draft',
      });
    }
    if (drafts.size) list.sort((a, b) => b.at - a.at);
    for (const {live, review} of runs.values()) {
      const index = list.findIndex(t => t.thread === live.thread);
      const prior = index < 0 ? undefined : list.splice(index, 1)[0];
      list.unshift({
        thread: live.thread, title: prior?.title ?? live.goal.slice(0, 240), preview: live.goal.slice(0, 240),
        at: live.at, mode: live.mode, profile: live.profile, status: review.value ? 'waiting' : 'running',
      });
    }
    return list;
  });
  const resource = computed(() => {
    const { inspected, entry, item, iconPath } = context();
    const doc = docs.current.value;
    const current = inspected ?? entry;
    const path = inspected?.path ?? doc?.path;
    if (!path || (!projectText(path) && !(current?.kind === 'texture' && path.split('/').every(publicName)))) return;
    if (!inspected && (doc?.external || (current?.kind !== 'texture' && (doc?.readOnly || (doc?.disk.bytes ?? 0) > textLimit)))) return;
    const selection = !inspected && doc?.model ? docs.selection.value : undefined;
    return {
      path, kind: current?.kind ?? path.split('.').at(-1), name: path.split('/').at(-1)!,
      id: (!inspected && item?.id) || current?.id, selection,
      preview: !inspected && current?.kind === 'item' && iconPath ? iconPath : path,
      revision: inspected ? undefined : doc?.revision,
      geometry: current?.kind === 'model' ? current.id ?? current.geometry?.[0] : undefined,
    };
  });
  const linked = computed(() => resource.value?.path !== excluded.value ? resource.value : undefined);
  watch(() => resource.value?.path, () => { excluded.value = ''; }, { flush: 'sync' });
  const showPreview = computed(() => ready.value && docked.value && !history.value);
  watch([() => linked.value?.preview, () => linked.value?.geometry, showPreview], async ([path, geometry, visible], _, cleanup) => {
    thumbnail.value = '';
    if (path && visible) {
      const controller = new AbortController();
      cleanup(() => controller.abort());
      const url = await context().thumbnail(path, geometry, controller.signal).catch(() => undefined);
      if (!controller.signal.aborted && url?.startsWith('data:image/png;base64,')) thumbnail.value = url;
    }
  }, { immediate: true });
  let disposed = false;
  const handles = new WeakMap<Document, string>();
  // A switch away invalidates outstanding selection leases, even when the
  // user returns to the same open model before answering the approval.
  watch(
    docs.current,
    (_, old) => {
      if (old && busy.value) handles.delete(old);
    },
    { flush: 'sync' }
  );
  const operations = new Set<string>();
  const edits = new Map<string, { handle: string; before: number; after: number }>();
  function editedDocument(op:string) {
    const handle = edits.get(op)?.handle;
    return handle ? docs.files.find(d => handles.get(d) === handle) : undefined;
  }
  function allowed(op: string, dir: 'undo' | 'redo') {
    const entry = edits.get(op),
      doc = editedDocument(op);
    if (
      !entry ||
      !doc?.revision ||
      handles.get(doc) !== entry.handle ||
      !doc.model ||
      doc.saving ||
      doc.external ||
      busy.value ||
      context().locked
    )
      return false;
    return dir === 'undo'
      ? doc.model.canUndo() && doc.model.getAlternativeVersionId() === entry.after
      : doc.model.canRedo() && doc.model.getAlternativeVersionId() === entry.before;
  }
  async function action(op: string, dir: 'undo' | 'redo') {
    if (allowed(op, dir)) await editedDocument(op)!.model![dir]();
  }
  function snapshot(doc?: Document, metadata = false): LiveDocument | undefined {
    if (!doc) return;
    if (!handles.has(doc)) handles.set(doc, crypto.randomUUID());
    const active = doc === docs.current.value;
    const { entry, item, locked } = context();
    const model = doc.model;
    const inspector =
      active && entry?.path === doc.path
        ? {
            kind: entry.kind,
            label: item?.name || entry.label,
            identifier: item?.id ?? entry.id ?? '',
            icon: item?.icon ?? entry.icon ?? '',
          }
        : undefined;
    return {
      handle: handles.get(doc)!,
      active,
      path: doc.path,
      revision: doc.revision,
      dirty: doc.dirty,
      disk: doc.disk.hash,
      text: metadata ? '' : (model?.getValue() ?? ''),
      locked: !model || !!doc.readOnly || doc.external || doc.saving || locked,
      saving: !!doc.saving, external: !!doc.external, readOnly: !!doc.readOnly,
      semantic: active ? context().semantic : undefined,
      diagnostics: docs.diagnosticSummary(doc, true),
      selection: active && docs.selection.value ? { ...docs.selection.value } : undefined,
      inspector,
    };
  }
  let remoteOperation='';
  async function documentReply(path?: string, change?: Commit, remoteKey?:string, owner?:string) {
    if (!path) return snapshot(docs.current.value, true);
    let doc = docs.files.find((d) => d.path === path);
    if (!change) return snapshot(doc);
    const b = change.before;
    const run = owner ? runs.get(owner) : undefined;
    const access = run?.permission;
    const valid = () => !disposed && (remoteKey ? remoteKey === remoteOperation :
      !!run && !run.stopped && runs.get(run.live.thread) === run);
    // The host resolves background items against the live project index.
    const reviewedTarget = !!remoteKey || access === 'autoReview' || change.native && access === 'onDemand';
    const unopened = !b.handle && b.revision === 0 && !b.active && (!change.save || change.applyAndSave);
    if (b.path !== path || !valid() || !remoteKey && access === 'readOnly') return;
    if (unopened) {
      if (doc || (!reviewedTarget && access !== 'full') || Date.now() >= change.expires) return;
      doc = await docs.relatedDocument(path,b.disk);
    }
    // Last check and edit run in one synchronous owner turn. No await here.
    const view = snapshot(doc);
    if (
      !doc?.model ||
      !view || view.active !== b.active || (!view.active && !reviewedTarget && access !== 'full') ||
      !valid() ||
      view.locked ||
      (!unopened && b.handle !== view.handle) ||
      b.disk !== view.disk ||
      (unopened ? 1 : b.revision) !== doc.model.getVersionId() ||
      b.dirty !== view.dirty ||
      b.text !== view.text ||
      Date.now() >= change.expires ||
      operations.has(change.operation)
    )
      return;
    operations.add(change.operation);
    if (change.save && !change.applyAndSave) {
      // persist captures the exact reviewed bytes before the first await, including a possible BOM.
      if (!doc.dirty || doc.model.getValue(undefined, true) !== change.replacement) return;
      return docs.persist(doc, change.resources ?? true).then(result => result.hash ? snapshot(doc) : undefined);
    }
    const version = doc.model.getAlternativeVersionId();
    const replacement=change.applyAndSave ? change.replacement.replace(/^\uFEFF/,'') : change.replacement;
    docs.replaceJson(doc, b.text, replacement);
    if (b.text !== replacement)
      edits.set(change.operation, {
        handle: view.handle,
        before: version,
        after: doc.model.getAlternativeVersionId(),
      });
    if (change.applyAndSave) {
      // Preserve this undo point even when diagnostics fail or the user types
      // during validation. Never persist a different version under this grant.
      const revision=doc.revision;
      const deadline=performance.now()+diagnosticWaitMs;
      while (doc.revision===revision && !docs.diagnosticSummary(doc,true) && valid() && Date.now()<change.expires && performance.now()<deadline)
        await new Promise(resolve=>setTimeout(resolve,100));
      const current=snapshot(doc);
      if (!current || current.locked || current.diagnostics?.errors!==0 || current.revision!==revision ||
          !valid() || Date.now()>=change.expires ||
          current.disk!==b.disk || doc.model.getValue(undefined,true)!==change.replacement) return current;
      if (doc.dirty) await docs.persist(doc,change.resources ?? true);
    }
    return snapshot(doc);
  }
  function setInfo(next: Info) {
    const last = info.value;
    if (!next.speech.ready || next.speech.engine !== last?.speech.engine) stopMic();
    info.value = next;
  }
  let modelSelectionEpoch=0;
  async function selectModel(id:string) {
    if (selectingModel.value || !info.value?.profiles.some(p=>p.id===id&&profileAvailable(p))) return;
    modelSelectionEpoch++;
    selectingModel.value=true;
    try {
      const result=await window.desktop.agent({type:'selectModel',id});
      if(disposed)return;
      if(result.info)setInfo(result.info);
      if(result.error)error.value=result.error;
    } catch { if(!disposed)error.value='failed'; }
    finally { selectingModel.value=false; }
  }
  const off = window.desktop.onAgent(async (sid, event) => {
    if (sid !== session || disposed) return;
    const run = 'thread' in event && event.thread ? runs.get(event.thread) : undefined;
    switch (event.type) {
      case 'liveOperation': remoteOperation=event.key;break;
      case 'mcpRaster': {
        const image=await import('./Attachments').then(m=>m.mcpRaster(event.source)).catch(()=>undefined);
        if(!disposed)void window.desktop.agent({type:'uiPreview',session,id:event.id,image});
        break;
      }
      case 'uiPreview': {
        const image=await uiBitmap(event.job).catch(()=>undefined);
        if(!disposed)void window.desktop.agent({type:'uiPreview',session,id:event.id,image});
        break;
      }
      case 'documents': {
        // A deletion notification is sent only after the main-process commit
        // releases the workspace queue. Finish cleanup before the next tool.
        if (event.removed) {
          try { await finishDeletion(new Set(event.removed)); }
          catch {
            void window.desktop.agent({type:'document',session,id:event.id});
            return;
          }
          if (disposed) return;
        }
        // One synchronous metadata snapshot. Bodies only travel on an exact path request.
        const documents = docs.files.map(doc => {
          const { text, inspector, selection, semantic, diagnostics, ...meta } = snapshot(doc, true)!;
          return { ...meta, diagnostics: docs.diagnosticSummary(doc) };
        });
        const {pending,locked,deletionBusy,inspected,inspectedHash}=context();
        void window.desktop.agent({ type: 'documents', session, id: event.id,
          list: { documents, pending, busy:locked || deletionBusy,
            inspected:inspected && inspectedHash ? {path:inspected.path,hash:inspectedHash} : undefined } });
        break;
      }
      case 'document': {
        const reply = (document?: LiveDocument) => window.desktop.agent({ type: 'document', session, id: event.id, document });
        void documentReply(event.path, event.commit,event.remoteKey,event.thread).then(reply, () => reply());
        break;
      }
      case 'activity':
        if (run) run.activity.value=event.activity;
        break;
      case 'artworkChanged':
        void refreshResources?.();
        void docs.checkDisk();
        docs.reindex();
        break;
      case 'result':
        if (run) {
          const { results, live } = run;
          results.value = [...results.value, event.outcome];
          const outcome = markRaw(event.outcome);
          const currentTurn = live.turns.at(-1);
          if (currentTurn) currentTurn.outcomes.push(outcome);
          else live.turns.push({ text: '', outcomes: [outcome] });
        }
        if (event.outcome.result.ok && ['artwork_import','artwork_bind','artwork_sync','item_create','item_edit','item_save','item_undo_create','texture_import','texture_register',
          'worldgen_edit','block_edit','document_edit','document_save','content_create','subpack_copy','resource_organize','resource_move','translation_edit','script_create','script_configure'].includes(event.outcome.call.name))
          void refreshResources?.();
        if (event.outcome.result.ok && ['artwork_import','artwork_bind','artwork_sync','content_create','subpack_copy','resource_move','translation_edit','script_create','script_configure','texture_register'].includes(event.outcome.call.name)) {
          // Model results use library addresses. Open buffers have their own document paths.
          void docs.checkDisk();
          docs.reindex();
        }
        break;
      case 'partial':
        if (event.take === take && capture.value === 'recording') partial.value = event.text;
        break;
      case 'speech':
        if (!event.speech.ready || info.value?.speech.engine !== event.speech.engine) {
          if (event.speech.issue === 'load') error.value = 'micError';
          stopMic();
        }
        if (info.value) info.value.speech = event.speech;
        break;
      case 'info':
        setInfo(event.info);
        break;
      case 'review':
        if (run && !run.stopped) run.review.value = event.review;
        break;
      case 'run': {
        const { kind, info: detail, task } = event.event;
        if (!run) return;
        const { live, finishThinking, appendThinking, appendText, review } = run;
        live.id = task;
        if (kind === 'model') {
          live.retry = '';live.waitMs = 0;
          finishThinking();
          live.turns.push({ text: '', outcomes: [] });
          live.streaming = true;
        }
        if (kind === 'thinking') appendThinking(String(detail.text));
        if (kind === 'delta') appendText(String(detail.text));
        if (kind === 'usage') {
          finishThinking();
          live.streaming = false;
        }
        if (kind === 'plan' && Array.isArray(detail.tools)) {
          live.plan = detail.tools.map(String);
          live.done = 0;
        }
        if (kind === 'retry') {
          if(live.streaming || detail.reason==='verification_failed' || detail.reason==='change_pending'){
            finishThinking();
            if(live.turns.length)live.turns.pop();
            live.streaming=false;
          }
          live.retry=String(detail.reason??'');
          live.waitMs=Number(detail.delay??0);
        }
        if (kind === 'retry' && detail.planning) live.plan = [];
        if (kind === 'tool') {
          finishThinking();
          live.tools.push(String(detail.tool));
        }
        if (kind === 'outcome') live.done++;
        if (kind === 'decision') review.value = undefined;
        break;
      }
    }
  });
  async function refresh() {
    const epoch=modelSelectionEpoch;
    try {
      const result = await window.desktop.agent({ type: 'threads', session });
      if (disposed) return;
      if (result.info && epoch===modelSelectionEpoch) setInfo(result.info);
      if (result.threads) {
        log.threads.value = result.threads;
        history.value = !!result.threads.length;
      }
      if (result.error) error.value = result.error;
    } catch {
      error.value = 'failed';
    } finally {
      ready.value = true;
    }
  }
  void refresh();
  const model = computed(() => info.value?.profiles.find(p => p.id === profile.value));
  const efforts = computed(() => model.value ? effortLevels(model.value) : []);
  const choices = reactive(new Map<string, Effort>());
  watch(info, current => {
    for (const [id, choice] of choices) {
      const entry = current?.profiles.find(p => p.id === id);
      if (!entry || !effortLevels(entry).includes(choice)) choices.delete(id);
    }
  });
  const effort = computed({
    get() {
      const value = choices.get(profile.value);
      return value && efforts.value.includes(value) ? value : undefined;
    },
    set(value: Effort | undefined) {
      if (value && efforts.value.includes(value)) choices.set(profile.value, value);
      else choices.delete(profile.value);
    },
  });
  const command = computed(() => compose(draft.value, mode.value));
  const canSend = computed(() => !selectingModel.value && (command.value.goal.startsWith('/') || !!profile.value) &&
    (!!command.value.goal || !command.value.plan && attachments.value.some(f=>!!f.image)));
  async function execute(resume?: Message, choice?: 'approve'|'deny',fresh?:Message):Promise<void> {
    if (running.value || selectingModel.value || history.value || log.loading.value || capture.value !== 'idle') return;
    if (!resume && !fresh && !canSend.value) return;
    if(fresh&&(fresh.historyOnly||fresh.thread!==thread.value||!fresh.profile||fresh.report.proposal||resume))return;
    if(resume && (resume.historyOnly || resume.thread!==thread.value ||
      !canResume(resume.report.status,!!resume.profile) && !resume.report.retryStep)){
      error.value='scope_changed';return;
    }
    // A changed permission or model needs a new run, never old approvals.
    const reconnect=resume?.profile&&!choice&&!resume.report.proposal&&!resume.goal.startsWith('/')?resume:undefined;
    if(reconnect && ((reconnect.permission&&reconnect.permission!==permission.value)||
      (profile.value&&profile.value!==reconnect.profile))){
      return execute(undefined,undefined,reconnect);
    }
    const original = draft.value;
    const goal = resume?.goal ?? fresh?.goal ?? (command.value.goal || t('agent.inspectUpload'));
    const turnMode = resume?.mode ?? fresh?.mode ?? command.value.mode;
    const direct = goal.startsWith('/');
    if (!resume && !direct && !profile.value) { settings(); return; }
    if (!resume && direct && attachments.value.length &&
        !(packageCommand(goal) && attachments.value.every(f=>f.nativeData && packageFileName.test(f.name)))) {
      error.value = 'choose'; return;
    }
    const id = thread.value, files = fresh?[]:attachments.value.map(a => ({ ...toRaw(a) }));
    const ref = direct || resume || fresh ? undefined : linked.value;
    const preview = model.value?.vision !== false;
    const reference = ref && { path: ref.path, revision: ref.revision,
      image: ref.kind !== 'texture' && preview ? thumbnail.value || undefined : undefined };
    const run = createRun(permission.value);
    const { live, entered, activity, finishThinking } = run;
    error.value = '';
    activity.value=resume?.activity;
    if (resume) entered.add('user');
    Object.assign(live, {
      goal, turns: (resume?.report.turns ?? []).map(t => ({ ...t, outcomes: t.outcomes.map(o => markRaw(o)), thinkingDone: true })), streaming: false, thinking: false,
      retry:'',waitMs:0,tools: [], done: 0, plan: [], id: resume?.id ?? '', key: crypto.randomUUID(),
      thread: id, mode: turnMode, profile: direct ? '' : resume?.profile ?? profile.value, at: Date.now(),
      names: resume?.attachments ?? files.map(f => f.name), reference: resume?.reference ?? ref?.path ?? '',
    });
    runs.set(id, run);
    const proposal=resume?.report.proposal;
    const request: Request = resume
      ? { type: 'resume', session, id: resume.id, permission:permission.value,
          proposalReply:proposal && choice ? {operation:proposal.operation,choice} : undefined }
      : { type: 'start', session, thread: id, goal: !fresh&&command.value.plan ? original.trim() : goal,
          ...(fresh?{continueFrom:fresh.id}:{}),profile: profile.value, mode:fresh?.mode??mode.value,
          effort: direct ? undefined : effort.value,
          permission:permission.value, attachments: files, reference };
    if (!resume&&!fresh) {
      draft.value = '';
      attachments.value = [];
    }
    let issue = '', reported = false, rebind=false;
    try {
      const result = await window.desktop.agent(request);
      // Only preflight errors without a report can fall back. Never retry an in-flight effect.
      if(reconnect && !result.message && (result.error==='scope_changed'||result.error==='not_ready') &&
        !disposed&&!run.stopped&&thread.value===id){
        rebind=true;
      } else if (result.message) {
        live.id = result.message.id;
        rowKeys.set(result.message, live.key);
        log.finish(result.message);
        // Keep the actual uploads available to retry with another model. A
        // failed image request must never be retried as a text-only prompt.
        if (!resume && ['image_rejected','image_request_failed','effort_rejected'].includes(result.message.report.reason ?? '')) {
          issue = result.message.report.reason!;
          reported = true;
        }
      } else issue = result.error ?? 'failed';
    } catch {
      issue = 'failed';
    } finally {
      if (issue && thread.value === id) {
        if (!resume && !fresh && !draft.value) { draft.value = original; attachments.value = files; }
        error.value = reported ? '' : issue;
        if (history.value) {
          keepDraft();
          error.value = '';
        }
      } else if (issue) {
        const saved = drafts.get(id);
        if (saved) drafts.set(id, { ...saved, error: reported ? '' : issue, ...(!resume && !saved.draft ? { draft: original, files } : {}) });
      }
      finishThinking();
      live.turns = [];
      runs.delete(id);
    }
    if(rebind&&reconnect)await execute(undefined,undefined,reconnect);
  }
  async function referenceFolder(action:'choose'|'remove') {
    try {
      const result=await window.desktop.agent({type:'referenceFolder',session,action});
      if (result.error) error.value=result.error;
      if (result.info) setInfo(result.info);
    } catch {error.value='not_ready';}
  }
  async function revealSource(path:string,line?:number,column=1,length=0) {
    if (busy.value) return;
    try {
      if (!projectText(path)) {
        const file=(await window.desktop.listResources(session)).find(e=>!e.folder&&(e.path===path||e.resourceId===path));
        if (!file || !projectText(file.path.slice(1))) { error.value='not_found'; return; }
        if (disposed || busy.value) return;
        path=file.path;
      }
      await docs.navigate(path,line?{startLineNumber:line,startColumn:column,endLineNumber:line,endColumn:column+length}:undefined);
    } catch { error.value='not_found'; }
  }
  async function stopJob(id:string) {
    if (!running.value) return;
    try {
      const reply=await window.desktop.agent({type:'stopJob',session,thread:thread.value,id});
      if (reply.error && reply.error!=='not_found') error.value=reply.error;
    } catch {error.value='not_ready';}
  }
  function stop(cancel = false, id = thread.value) {
    const run = runs.get(id);
    if (!run) return;
    run.stopped = true;
    run.review.value = undefined;
    void window.desktop.agent({ type: 'stop', session, thread: id, cancel });
  }
  function decide(choice: Decision['choice']) {
    const review = currentRun.value?.review;
    if (!review?.value) return;
    const { id, fingerprint } = review.value;
    review.value = undefined;
    void window.desktop.agent({ type: 'review', session, decision: { id, fingerprint, choice } });
  }
  function keepDraft() {
    if (draft.value || attachments.value.length || running.value || (log.current.value && (excluded.value || error.value))) {
      drafts.set(thread.value, { draft: draft.value, files: attachments.value, excluded: excluded.value,
        mode: mode.value, error: error.value, at: Date.now() });
    } else drafts.delete(thread.value);
  }
  function back() {
    stopMic();
    keepDraft();
    error.value = '';
    history.value = true;
  }
  function select(id: string = crypto.randomUUID()) {
    stopMic();
    if (id !== thread.value) {
      if (!history.value) keepDraft();
      const saved = drafts.get(id);
      const last = saved ?? threads.value.find(t => t.thread === id);
      thread.value = id;
      draft.value = saved?.draft ?? '';
      attachments.value = saved?.files ?? [];
      excluded.value = saved?.excluded ?? '';
      error.value = saved?.error ?? '';
      if (last) mode.value = last.mode === 'plan' ? 'react' : last.mode;
    } else if (history.value) {
      error.value = drafts.get(id)?.error ?? '';
    }
    drafts.delete(id);
    history.value = false;
    log.clear();
    if (log.current.value || running.value) void log.load();
  }
  async function exportHistory(scope:'all'|'thread',id?:string) {
    if(exportingHistory.value||disposed)return;
    if(scope==='thread'&&!id)return;
    historyExported.value=undefined;
    exportingHistory.value=true;
    try{
      const result=await window.desktop.agent(scope==='thread'?
        {type:'exportHistory',session,scope,thread:id!}:{type:'exportHistory',session,scope});
      if(disposed)return;
      if(result.error){error.value=result.error;return;}
      if(result.historyExport){error.value='';historyExported.value=result.historyExport;}
    }catch{if(!disposed)error.value='failed';}
    finally{exportingHistory.value=false;}
  }
  async function forget(id: string) {
    if (runs.has(id)) return;
    if (log.threads.value.some(t => t.thread === id)) {
      const r = await window.desktop.agent({ type: 'forget', session, thread: id });
      if (r.error) { error.value = r.error; return; }
    }
    log.threads.value = log.threads.value.filter(m => m.thread !== id);
    drafts.delete(id);
    if (thread.value === id || !threads.value.length) {
      select();
      history.value = !!threads.value.length;
    }
  }
  const voice = async (action: Extract<Request, { type: 'mic' }>['action']) => {
    const reply = await window.desktop.agent({ type: 'mic', session, take, action });
    if (reply.error) throw Error(reply.error);
    return reply.text ?? '';
  };
  function feed(samples: Float32Array) {
    // A 40 ms signal envelope, compressed for quiet voices. Only levels reach the UI.
    let energy = 0;
    for (const sample of samples) energy += sample * sample;
    const level = Math.sqrt(energy / samples.length);
    const bars = new Float32Array(levels.value.length);
    bars.set(levels.value.subarray(1));
    bars[bars.length - 1] = Math.min(1, Math.sqrt(Math.max(0, level - 0.001) * 6));
    levels.value = bars;
    const id = take;
    const fail = () => {
      if (id !== take || capture.value === 'idle') return;
      dictation.cancel();
      error.value = 'micError';
    };
    void window.desktop.agent({ type: 'pcm', session, take, samples }).then((r) => {
      if (r.error) fail();
    }, fail);
    samples.fill(0);
  }
  const dictation = new Dictation(
    {
      async begin() {
        await voice('begin');
      },
      feed,
      finish: () => voice('finish'),
      cancel: () => {
        void voice('cancel').catch(() => {});
      },
    },
    async (input, revoke, signal) => {
      await voice('arm');
      signal.throwIfAborted();
      return microphone(input, revoke, signal);
    },
    (s) => {
      capture.value = s;
      if (s === 'idle') {
        partial.value = '';
        levels.value = new Float32Array(160);
      }
    },
    () => void finishMic()
  );
  async function mic() {
    if (disposed || running.value || capture.value !== 'idle' || !info.value?.speech.ready) return;
    error.value = '';
    take = crypto.randomUUID();
    try {
      await dictation.begin();
    } catch (e) {
      if (!disposed)
        error.value = e instanceof DOMException && e.name === 'NotAllowedError' ? 'micDenied' : 'micError';
    }
  }
  async function finishMic(action: 'keep' | 'newline' = 'keep') {
    if (capture.value !== 'recording') return;
    const id = take;
    try {
      const text = await dictation.finish();
      if (disposed || id !== take || text === undefined) return;
      if (!text) {
        error.value = 'noSpeech';
        return;
      }
      draft.value += text + (action === 'newline' ? '\n' : '');
    } catch {
      if (!disposed && id === take) error.value = 'micError';
    }
  }
  function stopMic() {
    dictation.cancel();
    take = '';
  }
  function visibility() {
    if (document.hidden) stopMic();
  }
  window.addEventListener('blur', stopMic);
  document.addEventListener('visibilitychange', visibility);
  onBeforeUnmount(() => {
    disposed = true;
    for (const run of runs.values()) run.finishThinking();
    off();
    window.removeEventListener('blur', stopMic);
    document.removeEventListener('visibilitychange', visibility);
    stopMic();
    for (const id of runs.keys()) stop(false, id);
  });
  return reactive({
    session,
    thread,
    history,
    draft,
    error,
    ready,
    docked,
    log,
    threads,
    running,
    background,
    isRunning: (id: string) => runs.has(id),
    arrive,
    rowKey: (m: Message) => rowKeys.get(toRaw(m)) ?? m.id,
    linked,
    resource,
    thumbnail,
    excluded,
    attachments,
    canSend,
    command,
    model,
    effort,
    efforts,
    mode,
    permission,
    profile,
    selectingModel,
    selectModel,
    info,
    busy,
    review,
    partial,
    capture,
    levels,
    back,
    live,
    results,
    activity,
    stopJob,
    revealSource,
    referenceFolder,
    execute,
    stop,
    decide,
    select,
    forget,
    exportHistory,
    exportingHistory,
    historyExported,
    settings,
    mic,
    finishMic,
    stopMic,
    context,
    current: docs.current,
    action,
    allowed,
  });
}
