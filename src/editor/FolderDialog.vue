<script setup lang="ts">
import { t, failure, type Text } from '../../electron/i18n';
import { folderLabel, projectFolders } from './libraryTree';
import { computed, nextTick, ref, shallowRef, watch } from 'vue';
import type { Document } from './documents';
import type { Point, ReferenceReport, RemovalReview } from '../../electron/platforms/bedrock/references/graph';
import type { Move, MoveBaseline, MoveReview } from '../../electron/platforms/bedrock/references/move';
import ReferenceList from './ReferenceList.vue';
import DialogIssue from './DialogIssue.vue';
import DialogForm from './DialogForm.vue';
import FormInput from './FormInput.vue';
import { useFieldRejection } from './formFeedback';
import { LButton, LCheckbox, LDialog, LIcon, LInput, LSelect, LTooltip } from 'lattice-ui';
import type { Catalog, Entry } from '../../electron/platforms/bedrock/bedrock';
import { branch, byPosition, deletionBaseline, members, type DeleteBaseline, type DeleteFile, type Folder, type Organize } from '../../electron/platforms/bedrock/folders';
import { errorMessage } from '../start/projects';

const props = defineProps<{ session: string; projectName: string; catalog: Catalog; files: Document[];
  apply: (change: Organize, hash: string | null, impact?:RemovalReview) => Promise<void>;
  move: (moves:Move[], baseline:MoveBaseline) => Promise<void> }>();
const emit = defineEmits<{ locate: [point: Point] }>();
const labels = { get references() { return t('refs.title'); }, get batch() { return t('refs.batch'); },
  get new() { return t('folders.new'); }, get move() { return t('folders.move'); }, get place() { return t('folders.place'); }, get remove() { return t('folders.delete'); }, get delete() { return t('library.deleteTitle'); } };
const op = ref<keyof typeof labels>('new');
const opened = ref(false);
const form = ref<InstanceType<typeof DialogForm>>();
const busy = ref(false);
const error = ref<Text>('');
const folder = shallowRef<Folder>();
const selectedFolders = shallowRef<Folder[]>([]);
const path = ref('');
const name = ref('');
const parent = ref('');
const nameTouched = ref(false);
watch([name, parent], () => { error.value = ''; }, { flush: 'sync' });
const rejection = useFieldRejection(() => [opened.value, op.value, name.value, parent.value], ['errors.folderExists']);
const nameProblem = computed(() => {
  if (!opened.value || op.value !== 'new') return '';
  const value = name.value.trim();
  if (!value) return nameTouched.value ? t('folders.required') : '';
  if (value.length > 80 || /[\\/\x00-\x1f]/.test(value)) return t('folders.invalidName');
  return rejection.reason.value;
});
const originals = ref(false);
const snapshot = shallowRef<DeleteFile[]>();
const expected = shallowRef<DeleteBaseline>();
const report = shallowRef<ReferenceReport>();
const checking = ref(false);
const impact=computed(()=>report.value?.removal);
const cascade=computed(()=>{
  const chosen=new Set(listing.value);
  return impact.value?.deleted.filter(f=>!chosen.has(f.path))??[];
});
const destinations = ref<string[]>([]);
const addresses=computed(()=>new Map(props.catalog.entries?.map(file=>[file.path,file.virtualPath])));
const displayFile=(path:string)=>addresses.value.get(path)??path;
const planned=computed(()=>(snapshot.value??[]).map((file,i)=>({...file,destination:destinations.value[i]?.trim()??''}))
  .filter(m=>m.path!==m.destination&&displayFile(m.path)!==m.destination));
const review=shallowRef<MoveReview>();
const reverse=shallowRef<{sources:Move[];actual:MoveReview;redo:boolean}>();
const reverting=ref(false);
const requiresReview = (path: string) => /(?:^|\/)(?:features|feature_rules|worldgen\/(?:jigsaw_structures|structures))\//.test(path);
const needsReview=computed(()=>op.value==='batch' && planned.value.some(m=>requiresReview(m.path)));
const moveBaseline = (catalog: Catalog): MoveBaseline => ({
  tree: catalog.treeHash, imports: catalog.importsHash, atlas: catalog.atlasHash, terrain: catalog.terrainHash ?? null,
});
let baseline: MoveBaseline;
const unsaved = computed(()=>props.files.some(f=>f.dirty || f.saving || f.external));
const blocked = computed(()=>originals.value && (unsaved.value || !snapshot.value || !impact.value || checking.value));
const inspection = computed(()=>op.value==='references' || originals.value);
watch(()=>opened.value && needsReview.value && [planned.value,props.catalog,unsaved.value],(pending,_,cleanup)=>{
  review.value=undefined;
  if (!pending || busy.value) return;
  error.value='';
  if (unsaved.value) return;
  let stale=false;
  const timer=setTimeout(async()=>{
    try {
      const result=await window.desktop.reviewMove(props.session,planned.value,baseline);
      if (stale) return;
      if (reverting.value) {
        const previous=reverse.value?.actual.files;
        if (!previous || result.files.length!==previous.length || !result.files.every(f=>previous.some(p=>
          f.path===p.path && f.hash===p.nextHash && f.nextHash===p.hash))) throw failure('documents.changed');
      }
      review.value=result;
    } catch (e) {if (!stale) error.value=errorMessage(e);}
  },200);
  cleanup(()=>{stale=true;clearTimeout(timer);});
});
let inquiry = 0;
async function inspect() {
  if (!opened.value || !inspection.value || !listing.value.length) return;
  const token = ++inquiry;
  checking.value = true;
  report.value = undefined;
  try {
    const drafts = props.files.flatMap(f=>f.model && f.dirty ? [{path:f.path,text:f.model.getValue()}] : []);
    const paths=originals.value?[...listing.value]:listing.value.map(displayFile);
    const result = await window.desktop.references(props.session,{paths,drafts,deleting:originals.value,review:originals.value});
    if (token===inquiry) report.value = result;
  } catch (reason) { if (token===inquiry) error.value=errorMessage(reason); }
  finally { if (token===inquiry) checking.value=false; }
}
async function locate(point:Point) {
  if (busy.value) return;
  opened.value=false;
  ticket++;
  await nextTick();
  emit('locate',{...point,path:props.catalog.entries?.find(e=>e.virtualPath===point.path)?.path??point.path});
}
let ticket = 0;
async function capture(entries: Entry[]) {
  expected.value = deletionBaseline(props.catalog, entries);
  const current = ++ticket;
  const files = [];
  try {
    for (const { path, hash } of entries) {
      if (current !== ticket) return;
      files.push({ path, hash: hash ?? (await window.desktop.readDocument(props.session, path)).hash });
    }
    if (current === ticket) snapshot.value = files;
  } catch (e) { if (current === ticket) error.value = errorMessage(e); }
}
const listing = shallowRef<string[]>([]);
watch(()=>opened.value && inspection.value && [props.catalog, listing.value, ...props.files.map(f=>f.revision)],()=>{
  if (!busy.value) void inspect();
});
let hash: string | null;
const targets = computed(() => {
  const tree = props.catalog.tree;
  const skip = op.value === 'move' ? branch(tree, folder.value!.id) : new Set<string>();
  const options = [{ label: props.projectName + ' /', value: '' }];
  const folders = projectFolders(props.catalog).sort((a, b) => byPosition(tree, a.id, b.id));
  function visit(id: string, prefix: string) {
    for (const f of folders) {
      if (f.parent !== id || skip.has(f.id)) continue;
      options.push({ label: prefix + folderLabel(f), value: f.id });
      visit(f.id, prefix + folderLabel(f) + ' / ');
    }
  }
  visit('', '');
  return options;
});
function show(action: keyof typeof labels, dir?: Folder, resource = '', files: Entry[] = [], dirs: Folder[] = [],target?:string[]) {
  if (busy.value || opened.value) return;
  folder.value = dir;
  selectedFolders.value = dirs;
  path.value = resource;
  op.value = action;
  reverting.value=false;
  review.value=undefined;
  error.value = '';
  originals.value = action === 'delete' && files.length > 0;
  expected.value = undefined;
  snapshot.value = undefined;
  report.value = undefined;
  inquiry++;
  checking.value = false;
  baseline = moveBaseline(props.catalog);
  ticket++;
  name.value = '';
  nameTouched.value = false;
  hash = props.catalog.treeHash;
  parent.value = (action === 'move' ? dir?.parent : dir?.id) ?? '';
  const entries = action === 'remove' ? members(props.catalog, dir!.id) : files;
  listing.value = entries.map(e => e.path);
  destinations.value = target??listing.value.map(displayFile);
  if (entries.length && action!=='references') void capture(entries);
  opened.value = true;
  nextTick(() => {
    const input = form.value?.element?.querySelector<HTMLInputElement>('input[type=text]');
    if (input) input.select();
    else if (action === 'delete' || action === 'remove') {
      form.value?.element?.querySelector<HTMLButtonElement>('button[type=submit]:not(:disabled)')?.focus({ preventScroll: true });
    }
  });
}
watch([opened, blocked, busy], ([isOpen, isBlocked, isBusy]) => {
  if (!isOpen || isBlocked || isBusy || (op.value !== 'delete' && op.value !== 'remove')) return;
  nextTick(() => {
    const dialog = form.value?.element?.closest('dialog');
    const active = document.activeElement;
    if (!dialog || (active && dialog.contains(active) && active.closest('form'))) return;
    form.value?.element?.querySelector<HTMLButtonElement>('button[type=submit]:not(:disabled)')?.focus({ preventScroll: true });
  });
});
async function renameFile(entry: Entry, destination: string, catalog: Catalog) {
  if (busy.value || opened.value) throw failure('workbench.busy');
  // World-generation files can change identifiers. Keep their reference review.
  if (requiresReview(entry.path)) return show('batch', undefined, '', [entry], [], [destination]);
  const { path } = entry;
  const hash = entry.hash ?? (await window.desktop.readDocument(props.session, path)).hash;
  await props.move([{ path, hash, destination }], moveBaseline(catalog));
}
function deleteSelection(entries: Entry[], dirs: Folder[] = []) {
  if (entries.length || dirs.length) show('delete', undefined, '', entries, dirs);
}
function reverseAction(path:string) {
  const last=reverse.value;
  if (!last || !last.sources.some(m=>m.destination===path||m.destination===displayFile(path))) return;
  return last.redo?'redo':'undo';
}
function reverseMove() {
  const last=reverse.value;
  if (busy.value || opened.value || !last) return;
  const paths=new Map(props.catalog.objects.map(e=>[e.path,e]));
  for(const entry of props.catalog.objects)if(entry.virtualPath)paths.set(entry.virtualPath,entry);
  const entries=last.sources.map(m=>paths.get(m.destination));
  if (!entries.every((e):e is Entry=>!!e)) return;
  show('batch',undefined,'',entries,[],last.sources.map(m=>m.path));
  reverting.value=true;
}
async function submit() {
  if (busy.value || blocked.value || op.value==='references' ||
      op.value === 'new' && (!name.value.trim() || nameProblem.value)) return;
  const rejected = op.value === 'new' ? rejection.submitted() : undefined;
  busy.value = true;
  error.value = '';
  const id = folder.value?.id ?? '';
  try {
    let change: Organize;
    switch (op.value) {
      case 'batch': {
        if (!snapshot.value) throw failure('folders.wait');
        const moves=planned.value,view=review.value;
        if (needsReview.value && !view) throw failure('folders.wait');
        if (moves.length) {
          await props.move(moves,view?{...baseline,review:view.stamp}:baseline);
          reverse.value=view?.identifiers.length?{sources:moves,actual:view,redo:reverting.value && !reverse.value?.redo}:undefined;
        }
        opened.value = false;
        return;
      }
      case 'new': {
        const panel = props.catalog.tree.folders.find(f => f.id === parent.value)?.panel ??
          (props.catalog.roots.rp === undefined ? 'content' : 'assets');
        change = { op: 'new', name: name.value, panel, parent: parent.value };
        break;
      }
      case 'move': change = { op: 'move', id, parent: parent.value }; break;
      case 'place': change = { op: 'place', path: path.value, parent: parent.value }; break;
      case 'delete':
        if (!listing.value.length) {
          change = { op: 'removeFolders', folders: selectedFolders.value.map(f => f.id) };
          break;
        }
        if (!snapshot.value || !expected.value) throw failure('folders.wait');
        change = { op: 'delete', folders: selectedFolders.value.map(f => f.id), deleteFiles: snapshot.value, expected: expected.value, review:impact.value?.stamp };
        break;
      case 'remove': {
        if (originals.value && !snapshot.value) throw failure('folders.wait');
        change = { op: 'remove', id, deleteFiles: originals.value ? snapshot.value : undefined, expected: expected.value, review:impact.value?.stamp };
        break;
      }
    }
    await props.apply(change, hash, originals.value ? impact.value : undefined);
    opened.value = false;
  } catch (reason) {
    const message = errorMessage(reason);
    if (!rejected?.(message)) error.value = message;
    if (originals.value) void inspect();
  } finally { busy.value = false; }
}
defineExpose({ show, renameFile, deleteSelection, busy, reverseAction, reverseMove });
</script>

<template>
  <LDialog :model-value="opened" @update:model-value="if (!busy) { opened = $event; ticket++ }" :title="labels[op]" :close-on-backdrop="false"
           class="folder-dialog" :class="{wide:op==='references' || (op==='batch' && listing.length>1)}">
    <DialogForm ref="form" @submit.prevent="submit">
      <template v-if="op==='batch'">
        <p>{{ t('refs.moveHint') }}</p>
        <div class="destinations">
          <label v-for="(source,i) in listing" :key="source">{{ displayFile(source) }}
            <LInput v-model="destinations[i]" :readonly="reverting" :label="t('refs.destination')" :data-destination="source"
                    @update:model-value="snapshot && (error = '')"/>
          </label>
        </div>
        <p v-if="needsReview && unsaved" role="alert">{{ t('workbench.saveFirst') }}</p>
        <p v-else-if="needsReview && !review && !error">{{ t('native.renameWait') }}</p>
        <template v-if="review">
          <p v-if="review.identifiers.length">{{ t('native.renameReview') }}</p>
          <code v-for="change in review.identifiers" :key="change.path" data-feature-rename>
            {{ change.from }} → {{ change.to }} / {{ t('native.renameCount',{count:change.references}) }}
          </code>
          <p v-if="review.dynamicCount" class="danger">{{ t('native.dynamic',{count:review.dynamicCount}) }}</p>
          <template v-if="review.files.some(f=>f.hash && f.nextHash)">
            <small>{{ t('native.renamePaths') }}</small>
            <ul><li v-for="file in review.files.filter(f=>f.hash && f.nextHash)" :key="file.path" data-move-update>{{ file.path }}</li></ul>
          </template>
        </template>
      </template>
      <template v-else-if="op === 'remove' || op === 'delete' || op === 'references'">
        <template v-if="selectedFolders.length">
          <strong>{{ t('library.removeFolders') }}</strong>
          <ul><li v-for="dir in selectedFolders" :key="dir.id">{{ folderLabel(dir) }}</li></ul>
        </template>
        <strong v-if="op==='remove'">{{ t('folders.confirm', { name: folder ? folderLabel(folder) : '' }) }}</strong>
        <p v-if="!originals && op==='remove'">{{ t('folders.moveUp') }}</p>
        <template v-if="listing.length">
          <LCheckbox v-if="op === 'remove'" v-model="originals" :label="t('folders.permanent', { count: listing.length })"/>
          <div v-if="originals" class="impact" data-delete-review>
            <section v-if="cascade.length" data-cascade>
              <strong><LIcon name="link"/>{{ t('refs.cascade',{count:cascade.length}) }}</strong>
              <ul><li v-for="file in cascade" :key="file.path" :title="file.path">{{ file.path }}</li></ul>
            </section>
            <section v-if="impact?.updated.length">
              <strong><LIcon name="reset"/>{{ t('refs.update',{count:impact.updated.length}) }}</strong>
              <ul><li v-for="file in impact.updated" :key="file" :title="file">{{ file }}</li></ul>
            </section>
            <section v-if="impact?.retained.length">
              <strong><LIcon name="layers"/>{{ t('refs.shared',{count:impact.retained.length}) }}</strong>
              <ul><li v-for="f in impact.retained" :key="f.path" :title="f.path">{{ f.path }} ×{{ f.count }}</li></ul>
            </section>
            <section>
              <strong><LIcon name="trash"/>{{ t('refs.selected',{count:listing.length}) }}</strong>
              <ul><li v-for="file in listing" :key="file" :title="file">{{ file }}</li></ul>
            </section>
          </div>
          <ul v-else><li v-for="file in listing" :key="file">{{ file }}</li></ul>
          <p v-if="inspection && checking" role="status">{{ t('refs.pending') }}</p>
          <ReferenceList v-if="op==='references' && report" :report="report" :catalog="catalog" :busy="busy" @locate="locate"/>
          <p v-if="originals && unsaved" role="alert">{{ t('workbench.saveFirst') }}</p>
          <p v-else-if="originals && report?.dynamic.length" class="danger">{{ t('refs.dynamic') }}</p>
        </template>
      </template>
      <template v-else>
        <label v-if="op === 'new'">{{ t('folders.name') }}
          <FormInput v-model="name" :label="t('folders.name')" :reason="nameProblem" @update:model-value="nameTouched = true"/>
        </label>
        <p v-else>{{ path || (folder && folderLabel(folder)) }}</p>
        <label><span class="field-head">{{ t('folders.location') }}<LTooltip :text="t('folders.hint')"><LIcon name="info" class="hint-icon"/></LTooltip></span>
          <LSelect v-model="parent" :label="t('folders.target')" :options="targets"/></label>
      </template>
      <template #actions>
        <DialogIssue v-if="opened && error" :label="labels[op]" :reason="error"/>
        <LButton :disabled="busy" @click="opened = false; ticket++">{{ t(op==='references' ? 'common.close' : 'common.cancel') }}</LButton>
        <LButton v-if="op!=='references'" :autofocus="op==='delete' || op==='remove' || undefined" :icon="originals?'trash':undefined" :variant="originals ? 'danger' : 'primary'" type="submit" :disabled="busy || blocked || (op==='batch' && (!planned.length || needsReview && !review)) || (op==='new' && (!name.trim() || !!nameProblem))">
          {{ op==='batch' ? t('refs.apply') : originals ? t('folders.deleteFiles') : selectedFolders.length ? t('folders.remove') : op === 'remove' ? (listing.length ? t('folders.moveRemove') : t('folders.remove')) : t('common.ok') }}
        </LButton>
      </template>
    </DialogForm>
  </LDialog>
</template>

<style scoped>
.folder-dialog { width: var(--l-dialog-md); }
.folder-dialog.wide { width: var(--l-dialog-lg); }
.wide ul { max-height: 13vh; margin:0; }
.impact{max-height:48vh;overflow:auto;min-width:0;display:grid;gap:12px}
.impact strong{display:flex;align-items:center;gap:7px;font-size:13px}
.impact [data-cascade] strong{color:var(--l-danger)}
.impact ul{max-height:none;overflow:visible;list-style:none;margin:3px 0 0;padding:0 8px 0 23px;font-size:12px}
.impact li{overflow-wrap:anywhere}
.destinations { display:grid; gap:12px; overflow:auto; max-height:48vh; }
label:not(.l-switch, .l-check) { display: grid; gap: 6px; min-width: 0; }
.field-head { display: flex; align-items: center; gap: 6px; }
.hint-icon { width: 14px; height: 14px; color: var(--l-text-3); cursor: help; }
.hint-icon:hover { color: var(--l-text-2); }
p, ul { color: var(--l-text-2); font-size: 12.5px; }
ul { max-height: 24vh; overflow: auto; font-family: var(--l-mono); line-height: 1.7; }
.danger, p[role=alert] { color: var(--l-accent-amber); }
</style>
