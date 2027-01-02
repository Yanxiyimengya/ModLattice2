<script setup lang="ts">
import { t, type Text } from '../../electron/i18n';
import { computed, nextTick, ref, shallowRef } from 'vue';
import { LButton, LDialog, LIcon, LTooltip, validatePath } from 'lattice-ui';
import DialogIssue from './DialogIssue.vue';
import FormInput from './FormInput.vue';
import { useFieldRejection } from './formFeedback';
import type { Document } from './documents';
import { errorMessage } from '../start/projects';
import { structurePath } from '../../electron/platforms/bedrock/native/structureView';

const props = defineProps<{ saveAs: (path: string, source: Document) => Promise<void>;address:(path:string)=>string }>();
const emit = defineEmits<{ saved: [] }>();
type Decision = 'save' | 'discard' | 'cancel';
const confirmation = ref<{ path: string; reload: boolean; external: boolean }>();
let resolve: ((decision: Decision) => void) | undefined;

function ask(doc: Document, reason: 'close' | 'reload') {
  if (resolve) return Promise.resolve<Decision>('cancel');
  confirmation.value = { path: props.address(doc.path), reload: reason === 'reload', external: doc.external };
  return new Promise<Decision>(done => { resolve = done; });
}
function respond(result: Decision) {
  confirmation.value = undefined;
  resolve?.(result);
  resolve = undefined;
}

const opened = ref(false);
const form = ref<HTMLElement>();
const source = shallowRef<Document>();
const filename = ref('');
const busy = ref(false);
const error = ref<Text>('');
const relative = computed(() => filename.value.trim().replaceAll('\\', '/'));
const rejection = useFieldRejection(() => [opened.value, source.value, filename.value],
  ['documents.open', 'documents.exists']);
const pathProblem = computed(() => {
  if (!opened.value) return '';
  const path = relative.value.replace(/^\//,'');
  if (!path || path.endsWith('/')) return t('documents.filename');
  if (path.startsWith('/') || path.includes(':') || path.split('/').some(part => part === '.' || part === '..')) {
    return t('documents.relativePath');
  }
  if (validatePath(path, 'file')) return t('documents.invalidPath');
  if (source.value && structurePath(source.value.path) && !structurePath(path)) return t('documents.structurePath');
  return rejection.reason.value;
});

async function promptFile(doc: Document) {
  source.value = doc;
  const name=props.address(doc.path);
  filename.value = name.replace(/(\.[^./]+)$/, structurePath(doc.path)?'_copy$1':t('documents.copySuffix'));
  error.value = '';
  opened.value = true;
  await nextTick();
  const input = form.value?.querySelector('input');
  input?.focus();
  input?.setSelectionRange(filename.value.lastIndexOf('/') + 1, filename.value.lastIndexOf('.'));
}

async function confirm() {
  if (busy.value || pathProblem.value || !source.value) return;
  const rejected = rejection.submitted();
  error.value = '';
  busy.value = true;
  try {
    await props.saveAs(relative.value, source.value);
    opened.value = false;
    await nextTick();
    emit('saved');
  } catch (reason) {
    const message = errorMessage(reason);
    if (!rejected(message)) error.value = message;
  } finally {
    busy.value = false;
  }
}
const lines = shallowRef<import('../../electron/language/protocol').PreviewLine[]>();
let review: ((value: boolean) => void) | undefined;
const actionTitle=ref('');
function preview(changes: NonNullable<typeof lines.value>,title='') {
  if (review || resolve) return Promise.resolve(false);
  actionTitle.value=title;
  lines.value = changes;
  return new Promise<boolean>(done => { review = done; });
}
function decide(value: boolean) {
  lines.value = undefined;
  review?.(value);
  review = undefined;
}
defineExpose({ ask, promptFile, busy, preview });
</script>

<template>
  <LDialog :model-value="!!lines" class="edit-preview" :class="{'plugin-preview':actionTitle}" :title="actionTitle||t('documents.preview')" @update:model-value="!$event && decide(false)">
    <p v-if="!actionTitle">{{ t('documents.review') }}</p>
    <div class="diff">
      <section v-for="(line,i) in lines" :key="i">
        <strong>{{ address(line.file) }}<template v-if="line.line"> / {{ line.line }}</template></strong>
        <code class="before">− {{ line.before }}</code>
        <code class="after">+ {{ line.after }}</code>
      </section>
    </div>
    <div class="actions-row">
      <LButton @click="decide(false)">{{ t('common.cancel') }}</LButton>
      <LButton variant="primary" @click="decide(true)">{{ t('documents.apply') }}</LButton>
    </div>
  </LDialog>
  <LDialog :model-value="!!confirmation" class="document-dialog confirm-document" :title="confirmation?.reload ? t('documents.reload') : t('documents.save')"
           @update:model-value="!$event && respond('cancel')">
    <template v-if="confirmation">
      <strong>{{ confirmation.path }}</strong>
      <p v-if="confirmation.reload">{{ t('documents.reloadConfirm') }}</p>
      <p v-else-if="confirmation.external">{{ t('documents.external') }}</p>
      <p v-else>{{ t('documents.saveConfirm') }}</p>
      <div class="actions-row">
        <LButton @click="respond('cancel')">{{ t('common.cancel') }}</LButton>
        <LButton :variant="confirmation.reload ? 'danger' : 'secondary'" @click="respond('discard')">
          {{ confirmation.reload ? t('documents.discardReload') : t('documents.discard') }}
        </LButton>
        <LButton v-if="!confirmation.reload && !confirmation.external" variant="primary" @click="respond('save')">{{ t('commands.save') }}</LButton>
      </div>
    </template>
  </LDialog>
  <LDialog v-model="opened" class="document-dialog" :title="t('commands.saveAs')">
    <form ref="form" @submit.prevent="confirm">
      <label><span class="field-head">{{ t('documents.path') }}<LTooltip :text="t('documents.hint')"><LIcon name="info" class="hint-icon"/></LTooltip></span>
        <FormInput v-model="filename" :label="t('documents.path')" icon="file" :reason="pathProblem"
                   :resource="source?.path" @update:model-value="error = ''"/>
      </label>
      <div class="actions-row">
        <DialogIssue v-if="opened && error" :label="t('commands.saveAs')" :reason="error"/>
        <LButton :disabled="busy" @click="opened = false">{{ t('common.cancel') }}</LButton>
        <LButton type="submit" :disabled="!!pathProblem || busy" variant="primary">{{ t('commands.saveAs') }}</LButton>
      </div>
    </form>
  </LDialog>
</template>

<style scoped>
.edit-preview { width: var(--l-dialog-lg); }
.plugin-preview { width:var(--l-dialog-md); }
.diff { max-height: 48vh; overflow: auto; }
.diff strong { display: block; overflow-wrap: anywhere; margin: 12px 0 5px; }
.diff code { display: block; padding: 5px 8px; white-space: pre-wrap; overflow-wrap: anywhere; font: 13px var(--l-mono); }
.before { background: #dd54541a; }
.after { background: #45bb811c; }
.document-dialog { width: var(--l-dialog-md); overflow-wrap: anywhere; }
.confirm-document { width: var(--l-dialog-sm); }
label:not(.l-switch, .l-check) { display: grid; gap: 6px; }
.field-head { display: flex; align-items: center; gap: 6px; }
.hint-icon { width: 14px; height: 14px; color: var(--l-text-3); cursor: help; }
.hint-icon:hover { color: var(--l-text-2); }
p { color: var(--l-text-2); margin: 9px 0; }
.actions-row { display: flex; flex-wrap: wrap; justify-content: end; gap: 8px; margin-top: 20px; }
.actions-row .l-button { min-width: 76px; }
</style>
