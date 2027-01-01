import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import css from 'highlight.js/lib/languages/css';
import diff from 'highlight.js/lib/languages/diff';
import glsl from 'highlight.js/lib/languages/glsl';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import markdown from 'highlight.js/lib/languages/markdown';
import powershell from 'highlight.js/lib/languages/powershell';
import python from 'highlight.js/lib/languages/python';
import sql from 'highlight.js/lib/languages/sql';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';

for (const [id, grammar] of Object.entries({
  bash, cpp, csharp, css, diff, glsl, java, javascript, json, markdown,
  powershell, python, sql, typescript, xml, yaml,
})) hljs.registerLanguage(id, grammar);
hljs.registerAliases(['jsonc', 'json5'], { languageName: 'json' });
hljs.registerLanguage('mcfunction', h => ({
  contains: [
    h.HASH_COMMENT_MODE, h.QUOTE_STRING_MODE,
    { scope: 'keyword', match: /^\/?[a-z_]+/m },
    { scope: 'variable', match: /@[aeprs]\b/ },
    { scope: 'string', match: /[\w.-]+:[\w./-]+/ }, h.NUMBER_MODE,
  ],
}));
hljs.registerLanguage('molang', h => ({
  case_insensitive: true, keywords: 'return loop for_each break continue',
  contains: [
    h.APOS_STRING_MODE, h.NUMBER_MODE,
    { scope: 'built_in', match: /\b(?:query|q|math|variable|v|temp|t|context|c)\.[a-z_]\w*/ },
  ],
}));

export function highlight(text: string, language: string) {
  if (hljs.getLanguage(language)) return hljs.highlight(text, { language, ignoreIllegals: true }).value;
}
