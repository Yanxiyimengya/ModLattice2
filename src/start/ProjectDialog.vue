<script setup lang="ts">
import { t, msg, display, type Text } from '../../electron/i18n';
import { computed, nextTick, ref, watch } from 'vue';
import { LButton, LDialog, LIcon, LPropertyRow, LInput, LPathPicker, LSelect, LSwitch, LSegmentedControl, validatePath } from 'lattice-ui';
import { platformOptions } from '../editor/platformOptions';
import { validModId, type Scope } from '../../electron/application/itemTargets';
import { projectType, projectTypes, type ProjectType } from '../../electron/platforms/bedrock/projectTypes';
import { typeLabel, versionLabel } from './projects';
import { experimentNames, experimentsFor, type Experiment } from '../../electron/platforms/bedrock/compatibility/target';
import { validNamespace } from '../../electron/platforms/bedrock/bedrock';
import { errorMessage, newProject, settings, samePath, templates, versions, type Project, type ProjectKind } from './projects';
import { targetPicker } from './targetPicker';
import ProjectIcon from './ProjectIcon.vue';
import ProjectIcons from './ProjectIcons.vue';
import SettingsWindow, { type SettingSection } from '../settings/SettingsWindow.vue';

const emit = defineEmits<{ manifests: []; localize: []; runtime: []; problem:[message?:Text] }>();
const props = defineProps<{
  activePath?: string;
  projects: Project[];
  submit: (project: Project, folder: string, mode: 'create' | 'edit') => Promise<boolean>;
}>();
const options = (values: string[], current: string) =>
  Array.from(new Set([...values, current]), label => ({ value: label, label: versionLabel(label) }));
const selectedType = computed({
  get: () => projectType(draft.value.type) ?? '',
  set: (value: string) => {
    if (Object.hasOwn(projectTypes, value)) {
      draft.value.type = projectTypes[value as ProjectType];
      if(value!=='addon')draft.value.defaultScope='bedrock';
    }
  },
});
const typeOptions = computed(() => {
  const choices = templates.map(value => ({ value: value as string, label: value==='addon'?t('project.mod'):typeLabel(projectTypes[value]) }));
  if (!choices.some(o => o.value === selectedType.value)) choices.push({ value: selectedType.value, label: typeLabel(draft.value.type) });
  return choices;
});
const versionOptions = computed(() => options(versions, draft.value.version));
const opened = ref(false);
const form = ref<HTMLFormElement>();
type Action = 'create' | 'edit';
const action = ref<Action>('create');
const draft = ref<Project>(newProject('', ''));
const iconsOpen=ref(false);
const defaultScope=computed({
  get:()=>draft.value.defaultScope??'common',
  set:(scope:Scope)=>{
    draft.value.defaultScope=scope;
    if(scope!=='bedrock')draft.value.type=projectTypes.addon;
    error.value='';
  },
});
const folder = ref('');
const initial = ref(settings(draft.value));
const changed = computed(() => JSON.stringify(initial.value) !== JSON.stringify(settings(draft.value)));
function setExperiment(flag: string,value:boolean) {
  draft.value.experiments = {...draft.value.experiments,[flag]:value};
}
const worldFlags=computed(()=>(draft.value.platform??'bedrock')==='bedrock'&&defaultScope.value!=='java'?experimentsFor(draft.value.version):[]);
const sections = computed<SettingSection[]>(() => [
  { id: 'project', label: t('project.basic'), icon: 'settings', fields: [
    { id: 'name', label: t('project.name'), keywords: initial.value.name },
    ...(selectedType.value==='addon'?[{id:'platform',label:t('project.defaultScope'),keywords:'Java Bedrock'}]:[]),
    ...(defaultScope.value==='bedrock'?[{ id: 'type', label: t('project.type'), keywords: typeLabel(initial.value.type) }]:[]),
    ...(selectedType.value === 'world' ? [] : [{ id: 'namespace', label: t('project.namespace'), keywords: initial.value.namespace }]),
    ...(activeEdit.value ? [{id:'tools',label:[
      t('project.manifests'),t('project.manifestTerms'),
      ...(selectedType.value==='world'?[]:[t('commands.localize'),t('runtime.title'),'Minecraft Preview']),
    ].join(' ')}] : []),
  ] },
  { id: 'art', label: t('project.icon'), icon: 'color', fields: [{ id: 'icon', label: t('project.presets'), keywords: t('project.importIcon') }] },
  ...(defaultScope.value !== 'java' ? [{
    id:'bedrock', label:t('studio.scope.bedrock'), icon:'sliders' as const,
    fields: [
      { id:'version', label:t('project.version'), keywords:t('project.versionTerms') + initial.value.version },
      ...worldFlags.value.map(id=>({id,label:experimentNames[id],keywords:t('compatibility.experiments')+' '+experimentNames[id]})),
    ],
  }] : []),
]);
const error = ref<Text>('');
const busy = ref(false);
let request = 0;
let requestedName = '';
const nameIssue=computed(()=>{
  const value=draft.value.name.trim();
  return !value||/[\\/]/.test(value)||validatePath(value,'folder')?t('project.invalidName'):'';
});
const namespaceIssue=computed(()=>{
  if(selectedType.value==='world')return '';
  const value=draft.value.namespace??'';
  if(draft.value.defaultScope&&defaultScope.value!=='bedrock'&&!validModId(value))return t('studio.sharedNamespace');
  return validNamespace(value)?'':t('project.invalidNamespace');
});
const invalid=computed(()=>!!nameIssue.value||!!namespaceIssue.value);
watch(error,message=>emit('problem',message||undefined),{flush:'sync'});
watch([()=>draft.value.name,()=>draft.value.namespace],()=>{
  if(!busy.value&&action.value==='edit')error.value='';
});

function setName(name: string) {
  request++;
  error.value = '';
  requestedName = name;
  draft.value.name = name;
}

async function target() {
  const reserved: string[] = [];
  for (const p of props.projects) {
    const split = window.desktop.pathStyle === 'windows'
      ? Math.max(p.path.lastIndexOf('\\'), p.path.lastIndexOf('/')) : p.path.lastIndexOf('/');
    if (samePath(folder.value, p.path.slice(0, split + 1))) reserved.push(p.name, p.path.slice(split + 1));
  }
  return window.desktop.projectTarget(folder.value, requestedName.trim(), reserved);
}

// Do not overwrite later typing or a newer folder selection with an old response.
async function suggest() {
  if (invalid.value || !folder.value || action.value === 'edit') return;
  const id = ++request;
  const result = await target().catch(() => null);
  if (id !== request || !opened.value) return;
  if (result) draft.value.name = result.name;
  error.value = result ? '' : msg('project.unavailable');
}

async function show(mode: Action, project?: Project) {
  if (busy.value) return;
  action.value = mode;
  draft.value = project ? { ...project } : newProject('', '');
  iconsOpen.value=false;
  draft.value.namespace ??= 'studio';
  initial.value = settings(draft.value);
  setName(project?.name ?? t('project.defaultName'));
  if (mode !== 'edit') folder.value = await window.desktop.defaultFolder();
  opened.value = true;
  await suggest();
  await nextTick();
  const input = form.value?.querySelector('input');
  input?.focus();
  input?.select();
}
const activeEdit = computed(() => opened.value && action.value === 'edit' && draft.value.path === props.activePath);
const dirty = computed(() => activeEdit.value && changed.value);
async function saveActive() {
  if (!dirty.value) return;
  if (invalid.value) return msg(!validNamespace(draft.value.namespace ?? '') ? 'project.invalidNamespace' : 'project.invalidName');
  if (busy.value) return msg('workbench.busy');
  await confirm();
  if (dirty.value) return error.value || msg('workbench.saveFirst');
}
defineExpose({ show, dirty, saveActive, busy: computed(() => activeEdit.value && busy.value) });

async function setFolder(selected: string) {
  request++;
  folder.value = selected;
  if (opened.value) await suggest();
}

function choose(kind: ProjectKind) {
  iconsOpen.value=false;
  draft.value.kind = kind;
  draft.value.image = undefined;
  error.value = '';
}

async function importImage(file: File) {
  const current = draft.value;
  busy.value = true;
  try {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 16 * 1024 * 1024) {
      throw new Error();
    }
    const image = await createImageBitmap(file);
    const size = Math.min(image.width, image.height);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 192;
    canvas.getContext('2d')!.drawImage(image, (image.width - size) / 2, (image.height - size) / 2,
      size, size, 0, 0, 192, 192);
    image.close();
    current.image = canvas.toDataURL();
    iconsOpen.value=false;
    error.value = '';
  } catch {
    error.value = msg('project.imageFailed');
  } finally {
    busy.value = false;
  }
}

async function confirm() {
  if (invalid.value || busy.value) return;
  const id = ++request;
  busy.value = true;
  const editing = action.value === 'edit';
  const project = { ...draft.value, name: draft.value.name.trim() };
  if(selectedType.value==='world'&&!validNamespace(project.namespace??''))project.namespace='studio';
  try {
    if (!editing) {
      const resolved = await target();
      if (!resolved) throw new Error();
      Object.assign(project, resolved);
    }
    if (id !== request || !opened.value) return;
    if (await props.submit(project, folder.value, action.value)) opened.value = false;
  } catch (reason) {
    error.value = errorMessage(reason);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <SettingsWindow v-if="action === 'edit'" v-model="opened" :title="t('commands.edit')" class="project-dialog" :sections="sections" single :inert="busy">
    <template #default="{ group }">
      <section class="settings-sheet" :data-group="group.id">
        <h3><LIcon :name="group.icon"/>{{ group.label }}</h3>
        <ProjectIcons v-if="group.id === 'art'" grouped :draft="draft" @choose="choose" @import="importImage"/>
        <template v-else>
          <template v-for="field in group.fields" :key="field.id">
            <div v-if="field.id==='tools'" class="project-tools">
              <LButton v-if="selectedType!=='world'" data-open-localization variant="subtle" icon="text" :disabled="busy||changed"
                       @click="opened=false; emit('localize')">{{ t('commands.localize') }}</LButton>
              <LButton v-if="selectedType!=='world'" variant="subtle" icon="arrowUpRight" :disabled="busy||changed"
                       @click="opened=false; emit('runtime')">{{ t('runtime.title') }}</LButton>
              <LButton variant="subtle" icon="layers" :disabled="busy||changed"
                       @click="opened=false; emit('manifests')">{{ t('project.manifests') }}</LButton>
              <span v-if="changed" class="metadata-note">{{ t('project.saveFirst') }}</span>
            </div>
            <LPropertyRow v-else :label="field.label">
              <div v-if="field.id === 'name'" class="identity">
                <ProjectIcon :kind="draft.kind" :image="draft.image"/>
                <LInput v-model="draft.name" :label="t('project.name')" :invalid="!!nameIssue" :title="nameIssue||undefined"/>
              </div>
              <LSegmentedControl v-else-if="field.id==='platform'" v-model="defaultScope" :options="platformOptions()" :label="field.label"/>
              <LSwitch v-else-if="group.id==='bedrock' && field.id!=='version'" hide-label :label="field.label"
                :model-value="draft.experiments?.[field.id as Experiment]===true" @update:model-value="setExperiment(field.id,$event)"/>
              <LSelect v-else-if="field.id === 'type'" v-model="selectedType" :label="t('project.type')" :options="typeOptions"/>
              <LSelect v-else-if="field.id === 'version'" v-model="draft.version" :label="t('project.version')" :options="versionOptions"/>
              <LInput v-else-if="field.id === 'namespace'" :model-value="draft.namespace ?? ''" :label="t('project.namespace')"
                      :invalid="!!namespaceIssue" :title="namespaceIssue||undefined" @update:model-value="draft.namespace = $event"/>
            </LPropertyRow>
          </template>
          <p v-if="group.id==='bedrock' && draft.version!==initial.version" class="metadata-note">
            {{ versionLabel(initial.version) }} → {{ versionLabel(draft.version) }}
          </p>
        </template>
      </section>
    </template>
    <template #footer>
      <span v-if="error || invalid" role="alert">{{ error ? display(error) : nameIssue || namespaceIssue }}</span>
      <LButton :disabled="busy" @click="opened = false">{{ t('common.cancel') }}</LButton>
      <form class="save-settings" @submit.prevent="confirm">
        <LButton type="submit" variant="primary" :disabled="invalid || busy || !changed">{{ t('commands.save') }}</LButton>
      </form>
    </template>
  </SettingsWindow>
  <LDialog v-else v-model="opened" v-no-tooltips class="project-dialog" :title="t('project.create')" v-slot="{ close }">
    <form ref="form" @submit.prevent="confirm">
      <div class="fields">
        <LSegmentedControl data-project-platform v-model="defaultScope"
          :label="t('project.defaultScope')" :options="platformOptions()"/>
        <div class="identity">
          <LButton class="art-toggle" variant="subtle" :label="t('project.icon')" :aria-expanded="iconsOpen" @click="iconsOpen=!iconsOpen">
            <ProjectIcon :kind="draft.kind" :image="draft.image"/><LIcon name="chevronDown"/>
          </LButton>
          <label :title="nameIssue||undefined">{{ t('project.name') }}
            <LInput :model-value="draft.name" :label="t('project.name')" :invalid="!!nameIssue"
                    @update:model-value="setName" @focusout="suggest"/>
          </label>
        </div>
        <ProjectIcons v-if="opened&&iconsOpen" :draft="draft" @choose="choose" @import="importImage"/>
        <label v-if="defaultScope==='bedrock'">{{ t('project.type') }}
          <LSelect v-model="selectedType" :label="t('project.type')" :options="typeOptions"/>
        </label>
        <label v-if="selectedType !== 'world'" :title="namespaceIssue||undefined">{{ t('project.namespace') }}
          <LInput :model-value="draft.namespace ?? ''" @update:model-value="draft.namespace = $event" :label="t('project.namespace')" :invalid="!!namespaceIssue"/>
        </label>
        <label>{{ t('project.destination') }}
          <LPathPicker :model-value="folder" kind="folder" :label="t('project.destination')" :adapter="targetPicker"
                       readonly :disabled="busy" @update:model-value="setFolder"/>
        </label>
        <span v-if="namespaceIssue||error" role="alert">{{ namespaceIssue||display(error) }}</span>
      </div>
      <div class="buttons">
        <LButton @click="close">{{ t('common.cancel') }}</LButton>
        <LButton variant="primary" type="submit" :disabled="invalid || busy">{{ t('common.create') }}</LButton>
      </div>
    </form>
  </LDialog>
</template>

<style scoped>
.project-dialog.settings-window[open] {width:min(clamp(560px,58vw,1040px),calc(100vw - var(--l-dialog-margin) * 2));height:min(clamp(360px,56dvh,680px),calc(100dvh - var(--l-dialog-margin) * 2))}
.settings-sheet[data-group=bedrock] {--l-property-label-width:clamp(150px,55%,300px)}
.settings-sheet[data-group=art] :deep(.presets) {max-height:none;overflow:visible;padding-right:0}
.project-tools {display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:6px;border-top:1px solid var(--l-line);padding-top:12px}
.project-tools .metadata-note {flex-basis:100%}
@media(max-width:700px) {
  .settings-sheet[data-group=project] :deep(.l-property-row) {display:flex;flex-direction:column;align-items:stretch;gap:4px}
  .settings-sheet[data-group=project] :deep(.l-property-value) {width:100%}
  .project-tools {gap:4px}
}
.project-dialog.settings-window .identity { --icon-size: 32px; width: 100%; }
.identity :deep(.l-field) { flex: 1; min-width: 0; }
.save-settings { display: flex; }
.project-dialog:not(.settings-window) { width: var(--l-dialog-md); }
form, .fields, label:not(.l-switch, .l-check) { display: grid; min-width: 0; }
form { max-height: calc(100dvh - 110px); grid-template-rows: minmax(0, 1fr) auto; }
.fields { grid-template-columns: minmax(0, 1fr); overflow-y: auto; padding: 4px 4px 12px; gap: 12px; }
.metadata-note { color: var(--l-text-2); font-size: 12px; }
.fields [role=alert] { white-space:normal; overflow-wrap:anywhere; font-size:12px; }
.art-toggle { padding:4px; gap:3px; height:auto; border:1px solid var(--l-line); }
.art-toggle .l-icon { width:14px; color:var(--l-text-2); }
[data-project-platform] { width:100%; }
[data-project-platform] :deep([role=radio]) { flex:1; }
label:not(.l-switch, .l-check) { gap: 4px; flex: 1; }
.identity, .buttons { display: flex; gap: 12px; align-items: end; }
.identity { --icon-size: 42px; align-items: center; }
.buttons { gap: 8px; justify-content: flex-end; align-items: center; padding-top: 12px; border-top: 1px solid var(--l-line); }
.buttons .l-button { min-width: 76px; }
[role="alert"] { color:var(--l-danger); margin-right:auto; min-width:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
</style>
