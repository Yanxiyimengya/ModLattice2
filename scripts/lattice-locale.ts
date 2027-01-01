import type { Node } from 'estree';
import type { Plugin } from 'vite';
import { MagicString, walk } from 'vue/compiler-sfc';
import { zh } from '../electron/i18n/lattice';

// Lattice UI 0.8.0 has no locale provider. Adapt only its bundled UI literals in Vite's
// in-memory module. No DOM translation, mutation of package files or access to project values.
export function latticeLocale(): Plugin {
  const labels = new Map(Object.entries(zh).map(([key, text]) => [String(text), key]));
  return {
    name: 'modlattice-lattice-locale',
    enforce: 'pre',
    transform(code, id) {
      if (!id.replaceAll('\\', '/').endsWith('/dist/library/lattice-ui.mjs')) return;
      const output = new MagicString(code);
      const found = new Set<string>();
      let managedTitles = 0;
      const translated = (key: string) => {
        found.add(key);
        return '__mlText(' + JSON.stringify(key) + ')';
      };
      const start = (n: unknown) => (n as { start: number }).start;
      const end = (n: unknown) => (n as { end: number }).end;
      walk(this.parse(code), {
        enter(node: Node) {
          if (node.type === 'Literal' && typeof node.value === 'string') {
            const key = labels.get(node.value);
            if (key) output.overwrite(start(node), end(node), translated(key));
          }
          // The dialog manager copies options.title when opening. Preserve its getter
          // so a confirmation already on screen tracks the same locale as its buttons.
          if (node.type === 'ObjectExpression') {
            const props = node.properties.filter(p => p.type === 'Property');
            const fields = props.map(p => p.key.type === 'Identifier' && p.key.name);
            if (fields.join(',') === 'id,title,closeOnBackdrop,size,content' || fields.join(',') === 'id,title,closeOnBackdrop,content') {
              const title = props[1];
              output.overwrite(start(title), end(title), 'get title() { return ' +
                code.slice(start(title.value), end(title.value)) + ' }');
              managedTitles++;
            }
          }
          // The favorite button is a verb, the picker sidebar is a noun.
          if (node.type === 'BinaryExpression' && node.operator === '+' && node.left.type === 'Literal'
            && node.left.value === zh['lattice.favorites']) {
            const name = code.slice(start(node.right), end(node.right));
            output.overwrite(start(node), end(node), '__mlText("lattice.favorite", { name: ' + name + ' })');
            found.add('lattice.favorite');
            this.skip();
          }
          // A cached static text vnode would retain the first language.
          if (node.type === 'LogicalExpression' && node.right.type === 'AssignmentExpression') {
            const call = node.right.right;
            if (call.type !== 'CallExpression' || call.arguments[0]?.type !== 'Literal') return;
            const text = call.arguments[0].value;
            if (text !== zh['lattice.noItems'] && text !== zh['lattice.noMatches']) return;
            const createText = code.slice(start(call.callee), end(call.callee));
            output.overwrite(start(node), end(node), createText + '(' + translated(labels.get(text)!) + ', 1)');
            this.skip();
          }
          // Include formerly static labels in Vue's patch checks on already mounted controls.
          if (node.type !== 'CallExpression') return;
          const [, props, , flags] = node.arguments;
          if (props?.type !== 'ObjectExpression' || !props.properties.some(prop =>
            prop.type === 'Property' && prop.value.type === 'Literal' && labels.has(String(prop.value.value)))) return;
          if (flags?.type === 'Literal' && typeof flags.value === 'number') {
            output.overwrite(start(flags), end(flags), String((flags.value & ~8) | 16));
          } else if (node.arguments.length === 2 && props.properties.some(p =>
            p.type === 'Property' && p.value.type === 'Literal' && p.value.value === zh['lattice.close'])) {
            output.appendLeft(end(props), ', null, 16');
          }
        },
      });
      if (managedTitles !== 1) this.error('Review Lattice UI managed dialog title binding');
      const missing = Object.keys(zh).filter(key => !found.has(key));
      if (missing.length) this.error('Review Lattice UI locale bindings: ' + missing.join(', '));
      output.prepend("import { t as __mlText } from '/electron/i18n/index.ts';\n");
      return { code: output.toString(), map: output.generateMap({ hires: true }) };
    },
  };
}
