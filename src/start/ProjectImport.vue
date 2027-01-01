<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue';
import { LButton, LDialog, LIcon, LPathPicker } from 'lattice-ui';
import type { ProjectZipPreview } from '../../electron/api';
import { display, msg, t, type Text } from '../../electron/i18n';
import { displayProject, errorMessage, projectDetails, type Project } from './projects';
import ProjectIcon from './ProjectIcon.vue';
import { targetPicker } from './targetPicker';

const emit = defineEmits<{ imported: [project: Project] }>();
const opened = ref(false);
const busy = ref(false);
const saving = ref(false);
const preview = shallowRef<ProjectZipPreview>();
const project = computed(() => preview.value && displayProject(preview.value.project));
const folder = ref('');
const target = ref<{name: string; path: string} | null>(null);
const error = ref<Text>('');
const size = computed(() => {
  const bytes = preview.value?.bytes ?? 0;
  return bytes < 1024 ? bytes + ' B' : bytes < 1048576
    ? (bytes / 1024).toFixed(1) + ' KiB' : (bytes / 1048576).toFixed(1) + ' MiB';
});

async function resolveTarget(parent: string) {
  if (!preview.value) return;
  folder.value = parent;
  target.value = null;
  error.value = '';
  busy.value = true;
  try {
    target.value = await window.desktop.projectTarget(parent, preview.value.name, []);
    if (!target.value) error.value = msg('project.unavailable');
  } catch (reason) {
    error.value = errorMessage(reason);
  } finally {
    busy.value = false;
  }
}

async function show() {
  if (busy.value) return;
  busy.value = true;
  try {
    const selected = await window.desktop.pickProjectZip();
    if (!selected) return;
    preview.value = selected;
    target.value = null;
    error.value = '';
    await resolveTarget(folder.value || await window.desktop.defaultFolder());
    opened.value = true;
  } catch (reason) {
    discardPreview();
    error.value = errorMessage(reason);
    opened.value = true;
  } finally {
    busy.value = false;
  }
}
defineExpose({ show, busy });

function discardPreview() {
  const selected = preview.value;
  preview.value = undefined;
  if (selected) void window.desktop.importProject(selected.id, null).catch(() => {});
}

function cancel() {
  if (busy.value) return;
  opened.value = false;
  discardPreview();
  folder.value = '';
  error.value = '';
}

async function confirm() {
  if (!preview.value || !target.value || busy.value) return;
  saving.value = busy.value = true;
  try {
    const item = await window.desktop.importProject(preview.value.id, { folder: folder.value, name: target.value.name });
    opened.value = false;
    error.value = '';
    if (item) emit('imported', displayProject(item));
  } catch (reason) {
    error.value = errorMessage(reason);
  } finally {
    preview.value = undefined;
    folder.value = '';
    saving.value = busy.value = false;
  }
}
</script>

<template>
  <LDialog v-no-tooltips :model-value="opened" :title="t('commands.import')" class="project-import" :close-on-backdrop="false"
           :inert="busy" @update:model-value="!$event && cancel()">
    <form @submit.prevent="confirm">
      <div class="content">
        <template v-if="preview && project">
          <div class="summary">
            <ProjectIcon :kind="project.kind" :image="project.image"/>
            <div>
              <strong>{{ project.name }}</strong>
              <p>{{ projectDetails(project) }}</p>
            </div>
          </div>
          <div class="archive">
            <LIcon name="file"/>
            <span :title="project.path">{{ project.path }}</span>
            <span>{{ t('native.outFiles', { count: preview.files }) }} · {{ size }}</span>
          </div>
          <div class="destination">
            <label>{{ t('project.extractTo') }}
              <LPathPicker :model-value="folder" kind="folder" :label="t('project.extractTo')" :adapter="targetPicker"
                           readonly :disabled="busy" @update:model-value="resolveTarget"/>
            </label>
            <div v-if="target" class="directory" :title="target.path">
              <LIcon name="folder"/>{{ t('project.newFolder') }}<b>{{ target.name }}</b>
            </div>
          </div>
          <p v-if="!error">{{ t('project.importLocation') }}</p>
        </template>
        <div v-if="error" role="alert"><LIcon name="alert"/>{{ display(error) }}</div>
      </div>
      <div class="footer">
        <LButton v-if="preview" variant="subtle" class="repick" @click="show">{{ t('project.importZip') }}</LButton>
        <LButton @click="cancel">{{ t('common.cancel') }}</LButton>
        <LButton v-if="preview" variant="primary" type="submit" :disabled="busy || !target">
          {{ saving ? t('project.importing') : t('common.import') }}
        </LButton>
        <LButton v-else variant="primary" @click="show">{{ t('project.importZip') }}</LButton>
      </div>
    </form>
  </LDialog>
</template>

<style scoped>
.project-import { width:var(--l-dialog-md); --space:14px; }
.project-import[open] { display:grid; grid-template-rows:auto minmax(0,1fr); overflow:hidden; }
.project-import :deep(.l-dialog-body) { display:grid; min-height:0; min-width:0; }
form,.content { display:grid; gap:var(--space); min-width:0; min-height:0; grid-template-columns:minmax(0,1fr); overflow-wrap:anywhere; }
form { grid-template-rows:minmax(0,1fr) auto; }
.content { overflow-y:auto; padding:2px; }
.summary,.archive,.directory,.footer,[role=alert] { display:flex; align-items:center; gap:8px; }
.summary { --icon-size:42px; gap:12px; }
.summary strong { font-weight:600; font-size:16px; color:var(--l-text); }
p,.archive,.directory { color:var(--l-text-2); font-size:12px; }
.archive { margin-top:-4px; padding-bottom:var(--space); border-bottom:1px solid var(--l-line); }
.archive span:first-of-type { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--l-text); }
.archive span:last-of-type { margin-left:auto; flex:none; }
label,.destination { display:grid; grid-template-columns:minmax(0,1fr); gap:6px; }
.directory { padding-left:4px; }
.directory b { font-weight:500; color:var(--l-text); }
.directory .l-icon { color:var(--l-accent); }
[role=alert] { color:var(--l-danger); }
.footer { justify-content:flex-end; border-top:1px solid var(--l-line); padding-top:12px; }
.footer .l-button { min-width:76px; }
.repick { margin-right:auto; color:var(--l-text-2); }
@media (max-height:420px) {
  .project-import { --space:6px; }
  .project-import :deep(.l-dialog-body) { padding-block:6px 10px; line-height:1.4; }
  .summary { --icon-size:36px; }
  .footer { padding-top:6px; }
  .archive { margin-top:0; }
}
</style>
