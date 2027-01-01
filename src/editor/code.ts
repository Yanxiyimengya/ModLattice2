import './codeLocale';
import { editor, Uri, languages, type Environment } from 'monaco-editor/editor/editor.api.js';
// Register these services before the first standalone editor is constructed.
// Lazy language contributions also request them on later project opens.
import 'monaco-editor/editor/common/services/treeViewsDndService.js';
import 'monaco-editor/editor/contrib/codelens/browser/codeLensCache.js';
import 'monaco-editor/editor/browser/coreCommands.js';
import 'monaco-editor/editor/contrib/bracketMatching/browser/bracketMatching.js';
import 'monaco-editor/editor/contrib/clipboard/browser/clipboard.js';
import 'monaco-editor/editor/contrib/comment/browser/comment.js';
import 'monaco-editor/editor/contrib/contextmenu/browser/contextmenu.js';
import 'monaco-editor/editor/contrib/dropOrPasteInto/browser/copyPasteContribution.js';
import 'monaco-editor/editor/contrib/find/browser/findController.js';
import 'monaco-editor/editor/contrib/folding/browser/folding.js';
import 'monaco-editor/editor/contrib/format/browser/formatActions.js';
import 'monaco-editor/editor/contrib/gotoError/browser/gotoError.js';
import 'monaco-editor/editor/contrib/hover/browser/hoverContribution.js';
import 'monaco-editor/editor/contrib/linesOperations/browser/linesOperations.js';
import 'monaco-editor/editor/contrib/multicursor/browser/multicursor.js';
import 'monaco-editor/editor/contrib/snippet/browser/snippetController2.js';
import 'monaco-editor/editor/contrib/suggest/browser/suggestController.js';
import 'monaco-editor/editor/contrib/wordOperations/browser/wordOperations.js';
import 'monaco-editor/editor/standalone/browser/quickAccess/standaloneCommandsQuickAccess.js';
import 'monaco-editor/editor/standalone/browser/quickAccess/standaloneGotoLineQuickAccess.js';
import 'monaco-editor/languages/definitions/javascript/register.js';
import 'monaco-editor/languages/definitions/typescript/register.js';
import 'monaco-editor/languages/definitions/markdown/register.js';
import 'monaco-editor/editor/contrib/codeAction/browser/codeActionContributions.js';
import 'monaco-editor/editor/contrib/gotoSymbol/browser/link/goToDefinitionAtPosition.js';
import 'monaco-editor/editor/contrib/gotoSymbol/browser/goToCommands.js';
import 'monaco-editor/editor/standalone/browser/referenceSearch/standaloneReferenceSearch.js';
import 'monaco-editor/editor/contrib/parameterHints/browser/parameterHints.js';
import 'monaco-editor/editor/contrib/rename/browser/rename.js';
import 'monaco-editor/editor/contrib/readOnlyMessage/browser/contribution.js';
import { jsonDefaults } from 'monaco-editor/languages/features/json/register.js';
export { connectLanguage } from './semantic';
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker';
import JsonWorker from 'monaco-editor/language/json/json.worker.js?worker';
// Keep JSON tokenization, folding and formatting. All semantic providers have one owner.
jsonDefaults.setModeConfiguration({ ...jsonDefaults.modeConfiguration, diagnostics: false, completionItems: false, hovers: false });
for (const id of ['mcfunction', 'molang', 'minecraft-lang']) languages.register({ id });

(self as Window & { MonacoEnvironment?: Environment }).MonacoEnvironment = {
  getWorker(_, label) {
    if (label === 'json') return new JsonWorker();
    return new EditorWorker();
  },
};

for (const dark of [true, false]) {
  const background = dark ? '#1c1c1e' : '#fafafb';
  editor.defineTheme(dark ? 'lattice-dark' : 'lattice-light', {
    base: dark ? 'vs-dark' : 'vs', inherit: true, rules: [],
    colors: {
      'editor.background': background, 'editorGutter.background': background,
      'editor.lineHighlightBackground': dark ? '#262629' : '#f0f1f2',
      'editor.lineHighlightBorder': '#00000000', 'editorCursor.foreground': dark ? '#6ad2aa' : '#147459',
      'editor.selectionBackground': dark ? '#305448' : '#cce7dd',
      'editorSuggestWidget.selectedBackground': dark ? '#285348' : '#cce7dd',
      'peekViewEditor.background': dark ? '#192421' : '#eff7f4',
      'peekViewEditorGutter.background': dark ? '#192421' : '#eff7f4',
      'peekView.border': dark ? '#4b9e85' : '#198560',
      'editorLineNumber.foreground': dark ? '#818188' : '#717177',
    },
  });
}

export function createEditor(host: HTMLElement, theme: string, wrap: boolean) {
  return editor.create(host, {
    model: null, wordBasedSuggestions: 'off', theme: 'lattice-' + theme, automaticLayout: true, autoDetectHighContrast: false,
    hover: { above: false }, fixedOverflowWidgets: true,
    minimap: { enabled: false }, scrollBeyondLastLine: false, smoothScrolling: false,
    fontFamily: 'Cascadia Mono, Consolas, Microsoft YaHei UI, monospace', fontSize: 14,
    lineHeight: 22, lineNumbersMinChars: 3, padding: { top: 10, bottom: 10 },
    scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10 },
    stickyScroll: { enabled: false }, wordWrap: wrap ? 'on' : 'off',
    unicodeHighlight: { ambiguousCharacters: false }, links: false, tabSize: 2,
  });
}

export function createModel(uri: Uri, text: string, language: string) {
  const existing = editor.getModel(uri);
  if (existing) {
    if (existing.getValue() !== text) existing.setValue(text);
    editor.setModelLanguage(existing, language);
    return existing;
  }
  return editor.createModel(text, language, uri);
}

export { editor, Uri };
