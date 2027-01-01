import { h, type FunctionalComponent, type VNodeChild } from 'vue';
import { INCOMPLETE_IMAGE_PLACEHOLDER } from 'remend';
import { webAddress } from '../../electron/agent/content';
import { t } from '../../electron/i18n';
import type { Agent } from './useAgent';
import type { Block } from './markdown';
import ReplyCode from './ReplyCode.vue';
import ReplyImage from './ReplyImage.vue';
import ReplyMath from './ReplyMath.vue';

type Props = { block: Block; agent: Agent; pending: boolean };

const ReplyBlock: FunctionalComponent<Props> = ({ block, agent, pending }) => {
  function children(node: Node, depth: number): VNodeChild[] {
    return Array.from(node.childNodes, (child, index) => {
      if (child.nodeType === Node.TEXT_NODE) return child.textContent;
      if (child.nodeType === Node.ELEMENT_NODE) return element(child as Element, depth + 1, index);
    });
  }

  function element(el: Element, depth: number, index: number): VNodeChild {
    const tag = el.localName;
    if (depth > 32) return el.textContent;
    if (tag === 'pre') {
      const name = el.firstElementChild?.className.match(/^language-([\w.+#-]{1,32})$/i)?.[1];
      return h(ReplyCode, { language: name?.toLowerCase() ?? '', text: el.textContent, pending });
    }
    if (tag === 'span' && ['math-inline', 'math-display'].includes(el.className)) {
      return h(ReplyMath, { tex: el.textContent, display: el.className === 'math-display' });
    }
    if (tag === 'img') {
      const source = el.getAttribute('src') ?? '';
      const alt = el.getAttribute('alt') || el.getAttribute('title') || '';
      if (pending && source === INCOMPLETE_IMAGE_PLACEHOLDER) return alt;
      return h(ReplyImage, { key: index + ':' + source, source, alt, agent });
    }
    const content = children(el, depth);
    if (tag === 'a') {
      const url = webAddress(el.getAttribute('href'));
      if (!url || pending) return h('span', content);
      const visit = async (e: MouseEvent) => {
        e.preventDefault();
        try {
          const reply = await window.desktop.agent({ type: 'openLink', session: agent.session, url: url.href });
          if (reply.error) agent.error = 'linkFailed';
        } catch { agent.error = 'linkFailed'; }
      };
      return h('a', {
        href: url.href, title: url.href, rel: 'noopener noreferrer', draggable: false,
        onClick: visit, onAuxclick: (event: MouseEvent) => event.preventDefault(),
      }, content);
    }
    if (tag === 'table') {
      return h('div', { class: 'reply-table', tabindex: 0, role: 'region', 'aria-label': t('agent.table') },
        [h('table', content)]);
    }
    if (tag === 'th' || tag === 'td') {
      const align = el.getAttribute('align');
      const span = (attr: string) => Math.min(32, Math.max(1, Number(el.getAttribute(attr)) || 1));
      return h(tag, {
        align: align && ['left', 'right', 'center'].includes(align) ? align : undefined,
        colspan: span('colspan'), rowspan: span('rowspan'),
      }, content);
    }
    if (tag === 'ol') return h(tag, { start: Number(el.getAttribute('start') ?? 1) }, content);
    if (tag === 'details') return h(tag, { open: el.hasAttribute('open') }, content);
    if (tag === 'br' || tag === 'hr') return h(tag);
    return h(tag, content);
  }
  return children(block.body, 0);
};

export default ReplyBlock;
