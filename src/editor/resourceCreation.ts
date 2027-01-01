import type { IconName, MenuItem } from 'lattice-ui';
import type { Catalog } from '../../electron/platforms/bedrock/bedrock';
import { panels, resourceDecision, resourceTypes, type Content, type MotionKind } from '../../electron/platforms/bedrock/compatibility/resources';
import { display, t } from '../../electron/i18n';
import { isNative, profile, type Family, type NativeKind } from '../../electron/platforms/bedrock/native/registry';
import { shortcutFor } from '../settings/commands';
import { icons } from './libraryTree';

type TemplateKind = Content | MotionKind | 'model';
type Section = 'core' | 'rewards' | 'logic' | 'art' | 'generation' | 'advanced';
const layout: { id: Section; icon: IconName; kinds: Exclude<TemplateKind, NativeKind>[]; families: Family[] }[] = [
  { id: 'core', icon: 'star', kinds: ['item', 'block', 'entity', 'recipe', 'script'], families: [] },
  { id: 'rewards', icon: 'link', kinds: ['loot', 'trade'], families: [] },
  { id: 'logic', icon: 'code', kinds: ['behaviorAnimation', 'behaviorController'], families: ['gameplay'] },
  { id: 'art', icon: 'color', kinds: ['model', 'animation', 'controller', 'particle'], families: ['environment', 'interface'] },
  { id: 'generation', icon: 'layers', kinds: [], families: ['terrain', 'structures'] },
  { id: 'advanced', icon: 'settings', kinds: [], families: ['bindings'] },
];

// Both surfaces use the same list. A family opens the existing file-type
// dialog in the menu, but exposes individual templates in search results.
export function creationSections(catalog: Catalog) {
  const target = catalog.target ?? '';
  const available = panels(catalog.roots).flatMap(panel => resourceTypes(target, catalog.roots, panel));
  const templates = available.flatMap(entry => {
    const kind = entry.create;
    if (!kind) return [];
    const native = isNative(kind) ? profile(kind) : undefined;
    const gate = resourceDecision(target, kind);
    const reason = gate.allowed ? '' : display(gate.reason!);
    const path = entry.pack?.toUpperCase() + '/' + (native?.file ?? entry.directory);
    return [{ kind, label: entry.label, icon: icons[kind], family: native?.family, reason, path,
      keywords: [kind, entry.label, path, native?.root, native && t(`native.${native.family}`),
        kind === 'script' && 'JavaScript TypeScript', kind === 'function' && 'mcfunction',
        kind === 'structure' && 'mcstructure'].filter(Boolean).join(' ').toLowerCase() }];
  });
  return layout.flatMap(section => {
    const items: MenuItem[] = [];
    const choices = section.kinds.flatMap(kind => templates.filter(choice => choice.kind === kind));
    for (const choice of choices) {
      items.push({ id: 'create-' + choice.kind, icon: choice.icon, disabled: !!choice.reason,
        label: choice.label + (choice.reason ? ' / ' + choice.reason : '…') });
    }
    for (const family of section.families) {
      const members = templates.filter(choice => choice.family === family);
      if (!members.length) continue;
      choices.push(...members);
      items.push({ id: 'native-create-' + family, icon: members[0].icon,
        label: t('native.groupMenu', { family: t(`native.${family}`) }) });
    }
    return items.length ? [{ id: section.id, label: t(`library.${section.id}`), icon: section.icon, items, choices }] : [];
  });
}

export function creationMenu(sections: ReturnType<typeof creationSections>) {
  const menu: MenuItem[] = [];
  for (const [index, { id, label, icon, items }] of sections.entries()) {
    if (index && (sections[index - 1].id === 'core' || id === 'advanced')) {
      menu.push({ id: 'split-' + id, separator: true, label: '' });
    }
    if (id === 'core') menu.push(...items);
    else menu.push({ id: 'group-' + id, label, icon, children: items });
  }
  menu.push({ id: 'split-more', separator: true, label: '' });
  menu.push({ id: 'moreResources', label: t('commands.moreResources') + '…', icon: 'search', shortcut: shortcutFor('moreResources') });
  return menu;
}
