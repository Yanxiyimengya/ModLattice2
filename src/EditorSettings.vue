<script setup lang="ts">
import { t, display, type Text } from '../electron/i18n';
import AgentSettings from './agent/AgentSettings.vue';
import Plugins from './settings/Plugins.vue';
import { computed, ref, watch, nextTick } from 'vue';
import { LButton, LDialog, LIcon, LNumber, LPathPicker, LPropertyRow, LSwitch,
  LSegmentedControl, LSelect } from 'lattice-ui';
import SettingsWindow, { type SettingSection } from './settings/SettingsWindow.vue';
import ShortcutGroup from './settings/ShortcutGroup.vue';
import { customized, resetShortcuts, shortcutError, shortcutSections } from './settings/commands';
import { versions } from '../electron/platforms/bedrock/bedrock';
import { accents, appearanceDefaults, codeDefaults, fonts, settings, storageError } from './editor/settings';
import { targetPicker } from './start/targetPicker';
import { errorMessage } from './start/projects';

const props = defineProps<{ agent?: boolean; session?: string }>();
const category = ref<string | null>('all');
const opened = defineModel<boolean>({ required: true });
const languages = computed(() => [
  { value: 'auto', label: t('settings.automatic') },
  { value: 'zh-CN', label: t('settings.chinese') },
  { value: 'en-US', label: t('settings.english') },
] as const);
const tabs = [{ value: 'general', get label() { return t('settings.general'); } }, { value: 'shortcuts', get label() { return t('settings.shortcuts'); } }];
const tab = ref('general');
const confirmReset = ref(false);

const query = ref('');

const exportOptions = [{ value: '', get label() { return t('settings.followProject'); } }, ...versions.map(value => ({ value, label: value }))];
const themes = [
  { value: 'dark', get label() { return t('settings.dark'); }, icon: 'moon', attrs: { 'data-theme-option': 'dark' } },
  { value: 'light', get label() { return t('settings.light'); }, icon: 'sun', attrs: { 'data-theme-option': 'light' } },
] as const;
const folder = ref('');
const busy = ref(false);
const error = ref<Text>('');
async function updateFolder(path?: string | null) {
  busy.value = true;
  error.value = '';
  try {
    folder.value = await (path === undefined ? window.desktop.defaultFolder() : window.desktop.setDefaultFolder(path));
  } catch (reason) {
    error.value = errorMessage(reason);
  } finally {
    busy.value = false;
  }
}
watch(opened, value => {
  if (value) {
    tab.value = 'general';
    if (props.agent) void nextTick(() => { category.value = 'agent'; });
    void updateFolder();
  }
});
const codeFields = computed(() => [
  { id:'codeSize',label:t('settings.codeSize') },
  { id:'wrap',label:t('commands.wrap') },
  { id:'lineNumbers',label:t('settings.lineNumbers') },
  { id:'minimap',label:t('settings.minimap') },
]);
const general = computed<SettingSection[]>(() => [
  { id: 'appearance', label: t('settings.appearance'), icon: 'color', fields: [
    { id: 'language', label: t('settings.language'), keywords: languages.value.map(o => o.label + ' ' + o.value).join(' ') },
    { id: 'theme', label: t('settings.theme'), keywords: t('settings.themeTerms') },
    { id: 'accent', label: t('settings.accent'), keywords: t('settings.colorTerms') + accents.map(a => a.label).join(' ') },
    { id: 'font', label: t('settings.font'), keywords: t('settings.fontTerms') },
    { id: 'zoom', label: t('settings.zoom'), keywords: t('settings.zoomTerms') },
  ] },
  { id: 'projects', label: t('settings.projects'), icon: 'folder', fields: [
    { id: 'folder', label: t('settings.folder'), keywords: t('settings.folderTerms') + folder.value },
  ] },
  { id: 'code', label: t('shortcuts.code'), icon: 'code', fields: codeFields.value.map(f => ({
    id: f.id, label: f.label, keywords: f.id === 'codeSize' ? t('settings.fontKeyword') : 'Monaco',
  })) },
  { id:'plugins',label:t('plugins.title'),icon:'layers',fields:[
    {id:'plugins',label:t('plugins.install'),keywords:'JS JavaScript ESM plugins '+t('plugins.limit')},
  ] },
  { id: 'agent', label: t('agent.title'), icon: 'command', subsections: true, fields: [
    { id: 'models', label: t('agent.models'), icon: 'link', keywords: [t('agent.apiKey'), t('agent.address'), t('agent.directory'), t('agent.vendor'), 'Agent API OpenAI Anthropic DeepSeek Qwen'].join(' ') },
    { id:'mcp',label:t('agent.mcp'),icon:'layers',keywords:[t('agent.artwork'),t('agent.mcpServers'),t('agent.mcpLocal'),t('agent.mcpPeer'),'stdio HTTP SSE'].join(' ') },
    { id: 'speech', label: t('speech.title'), icon: 'text', keywords: t('speech.keywords') + ' SenseVoiceSmall Zipformer Sherpa ONNX CPU' },
  ] },
  { id: 'export', label: t('settings.export'), icon: 'arrowUpRight', fields: [
    { id: 'exportVersion', label: t('settings.target'), keywords: t('settings.targetTerms') },
  ] },
]);
</script>

<template>
  <SettingsWindow v-model="opened" v-model:category="category" v-model:tab="tab" v-model:query="query" class="editor-settings" :title="t('commands.preferences')"
                  :tabs="tabs" :single="tab==='general'" :filter-changes="tab === 'shortcuts'"
                  :placeholder="tab === 'shortcuts' ? t('settings.findShortcut') : t('settings.search')"
                  :sections="tab === 'shortcuts' ? shortcutSections : general">
    <template #default="{ group }">
      <ShortcutGroup v-if="tab === 'shortcuts'" :group="group"/>
      <Plugins v-else-if="group.id==='plugins'"/>
      <AgentSettings v-else-if="group.id === 'agent'" :session="session" :fields="group.fields"/>
      <section v-else class="settings-sheet" :data-group="group.id">
        <h3><LIcon :name="group.icon"/>{{ group.label }}</h3>
        <LPropertyRow v-for="field in group.fields" :key="field.id" :label="field.label" :data-field="field.id">
          <LSegmentedControl v-if="field.id === 'theme'" v-model="settings.theme" :label="t('settings.theme')" :options="themes"/>
          <div v-else-if="field.id==='accent'" class="swatches" role="group" :aria-label="field.label">
            <LButton v-for="a in accents" :key="a.value" :data-swatch="a.value" :aria-pressed="settings.accent===a.value"
              variant="subtle" icon-only :icon="settings.accent===a.value?'check':undefined" :label="a.label" :title="a.label"
              :style="{'--swatch':'var(--l-accent-'+a.value+')'}" @click="settings.accent=a.value"/>
          </div>
          <LNumber v-else-if="field.id==='codeSize'" v-model="settings.codeSize" :min="10" :max="32" :step="1" unit="px" :label="field.label"/>
          <LSwitch v-else-if="field.id==='wrap'||field.id==='lineNumbers'||field.id==='minimap'" hide-label :label="field.label" v-model="settings[field.id]"/>
          <LSelect v-else-if="field.id === 'language'" v-model="settings.language" :label="field.label" :options="languages"/>
          <LSelect v-else-if="field.id === 'font'" v-model="settings.font" :label="t('settings.font')" :options="fonts"/>
          <div v-else-if="field.id === 'zoom'" class="zoom">
            <LNumber :model-value="settings.zoom" :label="t('settings.zoom')" :min="75" :max="150" :step="5"
                     unit="%" :scrub-speed="0" @update:model-value="settings.zoom = Math.round($event)"/>
            <LButton variant="subtle" icon="reset" icon-only :label="t('commands.zoomReset')" :disabled="settings.zoom===100" @click="settings.zoom=100"/>
          </div>
          <LPathPicker v-else-if="field.id === 'folder'" :model-value="folder" kind="folder" :label="t('settings.folder')"
                       :adapter="targetPicker" readonly :disabled="busy" @update:model-value="updateFolder"/>
          <LSelect v-else-if="field.id === 'exportVersion'" v-model="settings.exportVersion" :label="t('settings.exportVersion')" :options="exportOptions"/>
        </LPropertyRow>
        <p v-if="group.id === 'projects' && error" role="alert">{{ display(error) }}</p>
      </section>
    </template>
    <template #footer="{ active }">
      <p v-if="storageError || shortcutError" role="alert">{{ t('settings.storageError') }}</p>
      <template v-if="tab === 'shortcuts'">
        <LButton icon="reset" variant="subtle" :disabled="!customized" @click="confirmReset = true">{{ t('settings.resetShortcuts') }}</LButton>
      </template>
      <template v-else>
        <LButton v-if="active === 'appearance'" variant="subtle" icon="reset" @click="Object.assign(settings, appearanceDefaults)" icon-only :label="t('settings.resetAppearance')" class="reset-category"/>
        <LButton v-if="active === 'code'" variant="subtle" icon="reset" @click="Object.assign(settings, codeDefaults)" icon-only :label="t('settings.resetCode')" class="reset-category"/>
        <LButton v-if="active === 'projects'" variant="subtle" icon="reset" :disabled="busy" @click="updateFolder(null)" icon-only :label="t('settings.resetFolder')" class="reset-category"/>
      </template>
      <LButton @click="opened = false">{{ t('common.close') }}</LButton>
    </template>
  </SettingsWindow>
  <LDialog v-model="confirmReset" :title="t('settings.resetShortcuts')" class="reset-shortcuts">
    <p>{{ t('settings.resetConfirmation') }}</p>
    <div class="l-dialog-actions">
      <LButton @click="confirmReset = false">{{ t('common.cancel') }}</LButton>
      <LButton variant="primary" @click="resetShortcuts(); confirmReset = false">{{ t('settings.resetShortcuts') }}</LButton>
    </div>
  </LDialog>
</template>

<style scoped>
.zoom { display: flex; flex-wrap: wrap; gap: 6px; min-width: 0; }
.zoom .l-number { flex: 1; min-width: 104px; }
.reset-category { margin-right:auto; }
.swatches { display:flex; flex-wrap:wrap; gap:5px; }
.swatches .l-button[data-swatch] {
  padding:3px; border-radius:50%; width:28px; height:28px; color:var(--l-surface);
  background:radial-gradient(circle,var(--swatch) 9.5px,transparent 10.5px);
}
.swatches .l-button:hover {box-shadow:inset 0 0 0 1px var(--swatch)}
.swatches .l-button[aria-pressed=true] { box-shadow:inset 0 0 0 1.5px var(--swatch); }
.editor-settings.single-settings[open] {width:min(clamp(580px,60vw,1080px),calc(100vw - var(--l-dialog-margin) * 2));height:min(clamp(380px,60dvh,720px),calc(100dvh - var(--l-dialog-margin) * 2))}
.editor-settings :deep(.settings-sheet .l-select) {max-width:300px}
</style>
