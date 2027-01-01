import {read} from '../../electron/serialization/values';
import { textureFile } from '../../electron/texture';
import { inspectNative } from '../../electron/platforms/bedrock/compatibility/inspect';
import {stockItem,stockFormat,stockIcon,oldItem,type StockItem} from '../../electron/platforms/bedrock/items/overrides';
import { componentDecision } from '../../electron/platforms/bedrock/compatibility/bedrock';
import type { Target } from '../../electron/platforms/bedrock/compatibility/target';
import { msg, failure, type Text } from '../../electron/i18n';
import { translatedName } from '../../electron/platforms/bedrock/languages';
import { scalarValue } from '../../electron/platforms/bedrock/items/catalog';
import { checkVersion, iconKey, iconPath, object, resourceJson, validId, type Catalog } from '../../electron/platforms/bedrock/bedrock';
import { errorMessage } from '../start/projects';
import type { Document } from './documents';

export interface Item {
  components: Record<string, unknown>;
  glint: boolean;
  translation?: string;
  id: string;
  name: string;
  category: string;
  icon: string;
  iconField: string[];
  canEditIcon: boolean;
  override?: StockItem;
  format: string;
  issues: Text[];
}
export const itemFields = {
  name: ['components', 'minecraft:display_name', 'value'],
  category: ['description', 'menu_category', 'category'],
  icon: ['components', 'minecraft:icon'],
};
export type Property = keyof typeof itemFields;


export function parseItem(doc: Document, catalog: Catalog, target: Target): { item?: Item; error?: Text } {
  if (!doc.model || !doc.revision) return {};
  try {
    const json = resourceJson(doc.model.getValue());
    const item = json?.['minecraft:item'];
    if (!object(item) || !object(item.description) || (item.components !== undefined && !object(item.components))) {
      throw failure('inspector.invalidItem');
    }
    const c = item.components ?? {};
    const value = c['minecraft:icon'];
    const id = item.description.identifier;
    if (typeof id!=='string') throw failure('inspector.unsupported');
    const override=stockFormat(stockItem(target,id),json.format_version);
    const displayName = c['minecraft:display_name'];
    const raw = typeof displayName === 'string' ? displayName : read(displayName,'value');
    const translation = typeof raw === 'string' && (Object.hasOwn(catalog.languages.strings, raw) || /^item\..+\.name$/.test(raw)) ? raw : undefined;
    const name = translation ? translatedName(catalog.languages, translation) || id : raw ?? '';
    const category = read(item.description,'menu_category','category') ?? 'items';
    if (typeof name!=='string' || typeof category!=='string') throw failure('inspector.unsupported');
    const icon = iconKey(value) ?? '';
    const issues: Text[] = [];
    const canEditIcon = componentDecision(target,json.format_version,'item','minecraft:icon').allowed;
    for (const finding of inspectNative('item',json,target)) {
      if (finding.level==='error' && (override || finding.code!=='format' || finding.message.key==='native.overrideVersion') &&
          !issues.some(i=>JSON.stringify(i)===JSON.stringify(finding.message)))
        issues.push(finding.message);
    }
    if (!override && !validId(id)) issues.push(msg('inspector.identifier'));
    if (catalog.objects.some(o => o.kind === 'item' && o.path !== doc.path && o.id === id)) issues.push(msg('inspector.duplicate'));
    const issue = override?undefined:checkVersion(json.format_version, target.version);
    if (issue) issues.push(issue);
    // Use the same scalar / { value } field and version gate as the component inspector.
    const glint = override && oldItem(override)?c['minecraft:foil']===true:scalarValue(c['minecraft:glint']) === true && !issue &&
      componentDecision(target,json.format_version,'item','minecraft:glint').allowed;
    if (catalog.roots.rp !== undefined && icon && !stockIcon(override,icon) && !catalog.objects.some(o => o.path === catalog.icons[icon])) issues.push(msg('inspector.noTexture', { icon }));
    return { item: { components: c, glint, translation, id, name, category, icon, canEditIcon, iconField: iconPath(value), format: json.format_version, issues,override } };
  } catch (error) { return { error: errorMessage(error) }; }
}
export function appearance(id: string, catalog: Catalog) {
  if (catalog.roots.rp === undefined) return;
  const matches = catalog.objects.filter(o => o.attachment?.items.includes(id));
  if (!matches.length) return;
  if (matches.length !== 1) return { error: msg('inspector.attachables') };
  const { geometry, texture } = matches[0].attachment!;
  const models = catalog.objects.filter(o => o.geometry?.includes(geometry));
  if (models.length !== 1) return { error: msg('inspector.noModel', { geometry }) };
  return { attachment: matches[0].path, hash: matches[0].hash, path: models[0].path, id: geometry, texture: textureFile(catalog.roots.rp+texture,path=>catalog.objects.some(row=>row.path===path)) };
}

// Bulk resolution for the animation picker. Ambiguous bindings cannot be
// previewed automatically, just as in the single-item inspector above.
export function appearanceIndex(catalog: Catalog) {
  type Row = Catalog['objects'][number];
  const attachments = new Map<string, Row | null>(), models = new Map<string, Row | null>();
  const paths = new Set<string>();
  for (const row of catalog.objects) {
    paths.add(row.path);
    for (const id of row.attachment?.items ?? []) {
      if (attachments.get(id)!==row) attachments.set(id,attachments.has(id) ? null : row);
    }
    for (const id of row.geometry ?? []) {
      if (models.get(id)!==row) models.set(id,models.has(id) ? null : row);
    }
  }
  return (id:string) => {
    const owner=attachments.get(id), rp=catalog.roots.rp;
    if (!owner?.attachment || rp===undefined) return;
    const { geometry, texture }=owner.attachment;
    const model=models.get(geometry);
    if (model) return { attachment:owner.path, hash:owner.hash, path:model.path, id:geometry,
      texture:textureFile(rp+texture,path=>paths.has(path)) };
  };
}
