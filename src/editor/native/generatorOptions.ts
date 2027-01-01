import {modes} from '../../../electron/worldgen/terrain';
import {t} from '../../../electron/i18n';

export function generatorOptions(scope:string){
  return [{value:'void',label:t('native.wg.void')},...modes.filter(mode=>mode!=='noise'||scope==='java')
    .map(value=>({value,label:t(`native.wg.${value}`)}))];
}
