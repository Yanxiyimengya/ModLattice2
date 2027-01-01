import { t } from '../../electron/i18n';
import { scopes } from '../../electron/application/itemTargets';
export const scopeIcons={common:'layers', bedrock:'vector3', java:'code'} as const;
export function platformOptions(){
  return scopes.map(value=>({value,label:t(`studio.scope.${value}`),icon:scopeIcons[value]}));
}
