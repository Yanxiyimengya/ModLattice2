import { t, preference, resolveLanguage, useLocaleSource, type Language } from '../../electron/i18n';
import { computed, reactive, ref, watch } from 'vue';
import { versions } from '../../electron/platforms/bedrock/bedrock';
import type { Theme } from '../../electron/api';

export const accents = [
  { value: 'teal', get label() { return t('settings.teal'); } }, { value: 'steel', get label() { return t('settings.steel'); } },
  { value: 'violet', get label() { return t('settings.violet'); } }, { value: 'amber', get label() { return t('settings.amber'); } },
  { value: 'rose', get label() { return t('settings.rose'); } }, { value: 'gray', get label() { return t('settings.graphite'); } },
] as const;
export const fonts = [
  { value: 'default', get label() { return t('settings.default'); } }, { value: 'system', get label() { return t('settings.system'); } },
  { value: 'yahei', get label() { return t('settings.yahei'); } },
] as const;
export const appearanceDefaults = {
  language: 'auto' as Language,
  theme: 'dark' as Theme, accent: 'teal' as typeof accents[number]['value'],
  font: 'default' as typeof fonts[number]['value'], zoom: 100,
};
export const codeDefaults = { wrap: false, codeSize: 14, minimap: false, lineNumbers: true };
const key = 'modlattice.editor';
export const storageError = ref(false);
export const settings = reactive({ ...appearanceDefaults, ...codeDefaults, exportVersion: '' });

try {
  const saved = JSON.parse(localStorage.getItem(key) ?? '{}');
  settings.language = preference(saved?.language);
  if (saved?.theme === 'light') settings.theme = 'light';
  settings.accent = accents.find(a => a.value === saved?.accent)?.value ?? appearanceDefaults.accent;
  settings.font = fonts.find(f => f.value === saved?.font)?.value ?? appearanceDefaults.font;
  if (Number.isInteger(saved?.zoom) && saved.zoom >= 75 && saved.zoom <= 150) settings.zoom = saved.zoom;
  if (Number.isInteger(saved?.codeSize) && saved.codeSize >= 10 && saved.codeSize <= 32) settings.codeSize = saved.codeSize;
  settings.wrap = saved?.wrap === true;
  settings.minimap = saved?.minimap === true;
  settings.lineNumbers = saved?.lineNumbers !== false;
  if (versions.includes(saved?.exportVersion)) settings.exportVersion = saved.exportVersion;
} catch { /* Use defaults when the saved preferences are unreadable. */ }

let receiving = false;
watch(() => ({ ...settings }), (value, previous) => {
  if (receiving) return;
  try {
    // Merge only changed fields so a second window cannot overwrite newer preferences.
    let saved;
    try { saved = JSON.parse(localStorage.getItem(key) ?? 'null'); } catch { /* Replace corrupt settings. */ }
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) saved = { ...value };
    for (const field of Object.keys(value) as (keyof typeof value)[]) {
      if (value[field] !== previous[field]) saved[field] = value[field];
    }
    localStorage.setItem(key, JSON.stringify(saved));
    storageError.value = false;
  } catch { storageError.value = true; }
}, { flush: 'sync' });

const system = ref([...navigator.languages]);
export const interfaceLocale = computed(() => resolveLanguage(settings.language, system.value));
useLocaleSource(() => interfaceLocale.value);
watch(interfaceLocale, value => {
  document.documentElement.lang = value;
  if (location.hash !== '#player') void window.desktop?.setInterfaceLocale(value);
}, { immediate: true, flush: 'sync' });

async function readSystemLanguages() {
  try {
    const languages = await window.desktop?.systemLanguages();
    system.value = languages ?? [...navigator.languages];
  } catch { system.value = [...navigator.languages]; }
}
void readSystemLanguages();
watch(() => settings.language, choice => {
  if (choice === 'auto') void readSystemLanguages();
});
window.addEventListener('languagechange', readSystemLanguages);
window.addEventListener('focus', readSystemLanguages);
window.addEventListener('storage', event => {
  if (event.key !== key && event.key !== null) return;
  receiving = true;
  try {
    settings.language = preference(JSON.parse(localStorage.getItem(key) ?? '{}')?.language);
  } catch { settings.language = 'auto'; }
  finally { receiving = false; }
});
