import { display } from '../../electron/i18n';
import type { TargetInfo } from '../../electron/runtime/protocol';

export function targetLabel(target: TargetInfo, compact = false) {
  const name = [target.platform, display(target.name), target.version].filter(Boolean).join(' ');
  return compact || !target.instance ? name : name + ' / ' + target.instance;
}
