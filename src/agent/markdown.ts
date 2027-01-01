import MarkdownIt from 'markdown-it';
import { tex } from '@mdit/plugin-tex';
import DOMPurify from 'dompurify';
import remend from 'remend';
import { t } from '../../electron/i18n';

const md = new MarkdownIt({ html: true, linkify: true, breaks: true, maxNesting: 24 });
md.linkify.set({ fuzzyLink: false, fuzzyEmail: false });
md.use(tex, {
  delimiters: 'all', mathFence: true,
  // Pass only the escaped formula through the HTML filter. KaTeX runs later
  // in an isolated component, so math never needs a CSS/SVG exception here.
  render: (value, display) =>
    '<span class="' + (display ? 'math-display' : 'math-inline') + '">' + md.utils.escapeHtml(value.trim()) + '</span>',
});
for (const tag of ['th', 'td']) {
  md.renderer.rules[tag + '_open'] = (tokens, i) => {
    const align = String(tokens[i].attrGet('style') ?? '').split(':')[1];
    return '<' + tag + (align ? ' align="' + align + '"' : '') + '>';
  };
}

const allowedTags = ('p br hr h1 h2 h3 h4 h5 h6 div span strong b i em s del ins u kbd mark sup sub small ' +
  'ul ol li blockquote pre code a img table caption thead tbody tfoot tr th td details summary').split(' ');

export interface Block {
  markup: string;
  body: DocumentFragment;
  tables: number;
  code: number;
  math: number;
  pictures: number;
}

function filter(markup: string): Block {
  // The fragment stays detached. ReplyBlock rebuilds Vue nodes, never copying
  // the whole attribute bag, classes, URLs, or any HTML into the app document.
  const body = DOMPurify.sanitize(markup, {
    RETURN_DOM_FRAGMENT: true, ALLOWED_TAGS: allowedTags,
    ALLOWED_ATTR: ['align', 'alt', 'href', 'src', 'start', 'title', 'class', 'open', 'colspan', 'rowspan'],
    ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false, ALLOWED_NAMESPACES: ['http://www.w3.org/1999/xhtml'],
  }) ?? document.createDocumentFragment();
  return {
    markup, body, tables: body.querySelectorAll('table').length, code: body.querySelectorAll('pre').length,
    math: body.querySelectorAll('span.math-inline, span.math-display').length, pictures: body.querySelectorAll('img').length,
  };
}

export function parseReply(source: string, streaming: boolean, last: Block[] = []): Block[] {
  try {
    // Remend is a display-only aid. Reparse the unmodified transcript on finish.
    const input = streaming ? remend(source, { linkMode: 'text-only', katex: false, pendingInlineMarkers: true }) : source;
    const env = { tableCellBudget: 512 };
    const tokens = md.parse(input, env);
    // Limit DOM amplification from dense or very sparse tables, retaining the original text.
    if (tokens.reduce((n, token) => n + 1 + (token.children?.length ?? 0), 0) > 8000) return [];
    const blocks: Block[] = [];
    // Raw HTML containers such as <details> may span Markdown paragraphs.
    const together = tokens.some(token => token.type === 'html_block');
    let start = 0, math = 0, pictures = 0, code = 0;
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      if (token.level !== 0 || token.nesting === 1 || (together && i < tokens.length - 1)) continue;
      const markup = md.renderer.render(tokens.slice(start, i + 1), md.options, env).trim();
      start = i + 1;
      if (!markup) continue;
      const previous = last[blocks.length];
      const block = previous?.markup === markup ? previous : filter(markup);
      math += block.math;
      pictures += block.pictures;
      code += block.code;
      // Also count raw HTML. Bound expensive child components even in a single paragraph.
      if (math > 64 || pictures > 16 || code > 64 || blocks.length >= 384) return [];
      blocks.push(block);
    }
    return blocks;
  } catch {
    return [];
  }
}

export function replySummary(blocks: Block[]) {
  const excerpts: string[] = [];
  let tables = 0, code = 0, math = 0, pictures = 0;
  for (const block of blocks) {
    const { body } = block;
    tables += block.tables;
    code += block.code;
    math += block.math;
    pictures += block.pictures;
    if (excerpts.length >= 2) continue;
    for (const node of body.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,summary')) {
      if (node.closest('table,pre')) continue;
      const text = node.textContent.trim().replace(/\s+/g, ' ').replace(/https?:\/\/\S+/gi, '');
      if (text && !excerpts.includes(text)) excerpts.push(text);
      if (excerpts.length >= 2) break;
    }
  }
  const chars = Array.from(excerpts.join(', '));
  const excerpt = chars.length > 112 ? chars.slice(0, 111).join('') + '…' : chars.join('');
  const counts = [
    tables && t('agent.tableCount', { count: tables }),
    code && t('agent.codeCount', { count: code }),
    math && t('agent.mathCount', { count: math }),
    pictures && t('agent.pictureCount', { count: pictures }),
  ].filter(Boolean).join(', ');
  return { excerpt, counts };
}
