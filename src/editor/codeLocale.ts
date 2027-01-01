// Load the installed Monaco pack before editor contributions register their commands.
// Keep models, undo stacks and the editor instance alive on an interface language change.
import 'monaco-editor/nls/lang/zh-cn.js';
import { watch } from 'vue';
import { interfaceLocale } from './settings';

const nls = globalThis as typeof globalThis & {
  _VSCODE_NLS_MESSAGES?: string[];
  _VSCODE_NLS_LANGUAGE?: string;
};
const chinese = nls._VSCODE_NLS_MESSAGES;
watch(interfaceLocale, language => {
  nls._VSCODE_NLS_LANGUAGE = language.toLowerCase();
  nls._VSCODE_NLS_MESSAGES = language === 'zh-CN' ? chinese : undefined;
}, { immediate: true, flush: 'sync' });
