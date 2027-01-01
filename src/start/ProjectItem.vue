<script setup lang="ts">
import { computed } from 'vue';
import { LButton, LIcon } from 'lattice-ui';
import { t } from '../../electron/i18n';
import { displayDate, projectDetails, type Project, type ProjectAction } from './projects';
import ProjectIcon from './ProjectIcon.vue';
import StartIcon from './StartIcon.vue';

const props = defineProps<{ project: Project; selected: boolean; tabStop: boolean; controls?: string }>();
const invalid = computed(() => !!props.project.metadataError);
const emit = defineEmits<{
  action: [action: ProjectAction, project: Project];
  remove: [];
  choose: [event: MouseEvent];
  context: [event: MouseEvent];
  navigate: [event: KeyboardEvent];
  focus: [];
}>();

function activate(action: ProjectAction) {
  if (!invalid.value) emit('action', action, props.project);
}
</script>

<template>
  <div class="project-row" :class="{ selected, invalid }" @contextmenu.stop.prevent="emit('context', $event)">
    <!-- Keep unavailable entries in the roving focus order for selection and Delete. -->
    <button class="open-project" :aria-label="project.name" aria-haspopup="menu"
            :aria-disabled="invalid || undefined" :aria-description="invalid ? t('recent.invalid') : undefined"
            :aria-pressed="selected" :tabindex="tabStop ? 0 : -1"
            :aria-expanded="!!controls" :aria-controls="controls" @focus="emit('focus')"
            @click="emit('choose', $event)" @dblclick="activate('open')"
            @keydown.enter.prevent="activate('open')"
            @keydown.space.prevent @keyup.space.prevent="activate('open')"
            @keydown.f2.prevent="activate('edit')"
            @keydown="emit('navigate', $event)"/>
    <ProjectIcon :kind="project.kind" :image="project.image"/>
    <div class="identity">
      <span class="name">{{ project.name }}</span>
      <span v-if="invalid" class="details invalid-label"><LIcon name="alert"/>{{ t('recent.invalid') }}</span>
      <span v-else class="details">{{ projectDetails(project) }}</span>
    </div>
    <div class="location">
      <LIcon v-if="invalid" class="folder-placeholder" name="folderFilled"/>
      <LButton v-else class="folder" variant="subtle" icon="folderFilled" :label="t('recent.revealNamed', { name: project.name })"
               @click="activate('reveal')"/>
      <span class="path">
        <template v-for="(part, i) in project.path.split(/(?<=[\\/])/)" :key="i">{{ part }}<wbr/></template>
      </span>
    </div>
    <time :datetime="project.lastUsed">{{ displayDate(project.lastUsed) }}</time>
    <LButton v-if="invalid" variant="subtle" class="remove-project" icon="trash"
             :label="t('recent.removeNamed', { name: project.name })" @click="emit('remove')"/>
    <LButton v-else variant="subtle" class="star"
             :label="t(project.favorite ? 'recent.unfavoriteNamed' : 'recent.favoriteNamed', { name: project.name })"
             :aria-pressed="project.favorite" @click="activate('favorite')">
      <StartIcon name="star"/>
    </LButton>
  </div>
</template>

<style scoped>
.project-row {
  position: relative;
  display: grid;
  grid-template-columns: var(--icon-size) minmax(0, 1fr) auto 30px;
  grid-template-areas: 'icon name date star' 'icon path date star';
  column-gap: var(--list-gap);
  align-items: center;
  min-height: 61px;
  padding: 8px 6px 9px 10px;
}
.open-project {
  position: absolute;
  inset: 0;
  transform-origin: top left;
  border-bottom: 1px solid var(--l-line);
  transition: background-color var(--l-fast);
}
.project-icon, .identity, time, .location { position: relative; pointer-events: none; }
.project-icon { grid-area: icon; }
.identity {
  grid-area: name;
  display:grid;
  min-width:0;
  gap:2px;
}
.details { font-size:12px; color:var(--l-text-2); overflow-wrap:anywhere; }
.name {
  font-size: 14px;
  font-weight: 550;
  text-align: left;
  overflow-wrap: anywhere;
}
.location {
  grid-area: path;
  display: flex;
  align-items: center;
  margin-left: -5px;
  gap: 1px;
}
.path { font-size: 12px; color: var(--l-text-2); overflow-wrap: anywhere; }
time { grid-area: date; font-size: 12px; color: var(--l-text-2); font-variant-numeric: tabular-nums; white-space: pre; }
.star, .remove-project, .folder { flex: none; border-radius: 4px; padding: 0; color: var(--l-text-2); }
.folder { --l-control-h: 26px; width: 26px; pointer-events: auto; }
.folder .l-icon { width: 16px; height: 16px; }
.star, .remove-project { grid-area: star; width: 30px; --l-control-h: 30px; color: var(--l-text-3); }
.star svg { width: 16px; height: 16px; transition: scale var(--l-motion) var(--l-ease); }
.star[aria-pressed="true"] { background: transparent; color: var(--l-accent-amber); }
.star[aria-pressed="true"] svg { fill: currentColor; }
.star:active svg { scale: .84; }
.star:hover { background: var(--l-line); color: var(--l-accent-amber); }
.folder:hover { background: var(--l-line); color: var(--l-accent); }
[data-theme="light"] .folder {
  color: color-mix(in srgb, var(--l-text-3) 72%, var(--l-surface));
}
[data-theme="light"] .folder:hover {
  color: color-mix(in srgb, var(--l-accent) 52%, var(--l-surface));
  background: color-mix(in srgb, var(--l-accent) 7%, transparent);
}

.grid .project-row {
  grid-template-columns: var(--icon-size) minmax(0,1fr) 30px;
  grid-template-areas: 'icon name star' 'icon date star' 'path path path';
  height: 100%;
  min-height: 98px;
  column-gap: 10px;
  padding: 13px 11px 9px 14px;
}
.grid .open-project { border: 1px solid var(--l-line-strong); border-radius: 5px; }
.grid .location { margin-top: 7px; }
.grid .name { font-weight: 550; }
.project-row:hover .open-project { background: var(--l-exp-row-hover); }
.open-project:active, .project-row.selected .open-project { background: var(--l-accent-soft); }
.list .selected .open-project { box-shadow: inset 3px 0 var(--l-accent); }
.grid .selected .open-project { border-color: var(--l-accent); }

.invalid .open-project { cursor: default; --l-accent: var(--l-text-3); --l-accent-soft: var(--l-line); }
.invalid .project-icon { filter: grayscale(1); opacity: .55; }
.invalid .name { color: var(--l-text-2); }
.invalid :is(.path, time, .folder-placeholder) { color: var(--l-text-3); }
.folder-placeholder { width: 16px; height: 16px; margin: 5px; }
.invalid-label { display: flex; align-items: center; gap: 4px; }
.invalid-label .l-icon { width: 13px; height: 13px; }
.remove-project:hover { color: var(--l-danger); background: var(--l-line); }

@container (min-width: 720px) {
  .list .project-row {
    grid-template-columns: var(--list-columns);
    grid-template-areas: 'icon name path date star';
    min-height: 62px;
  }
  .list time { text-align: right; }
}
@media (max-width: 620px) {
  .list time { white-space: normal; width: 70px; text-align: right; }
}
@media (max-width: 500px) {
  .list .project-row {
    grid-template-columns: var(--icon-size) minmax(0,1fr) 30px;
    grid-template-areas: 'icon name star' 'icon date star' 'path path path';
  }
  .list time { white-space: pre; width: auto; text-align: left; }
}
</style>
