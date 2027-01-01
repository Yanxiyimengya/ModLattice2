import * as quest from './quest';
import * as graph from './graph';
import * as compatibility from './compatibility';
import * as bedrockNative from './bedrockNative';
import * as scene from './scene';
import * as uiDesigner from './uiDesigner';
import * as agent from './agent';
import * as inspectorTools from './inspectorTools';
import * as discovery from './discovery';
import * as entity from './entity';
import * as controller from './controller';
import * as motion from './animation';
import * as voxel from './voxel';
import * as assets from './assets';
import * as blocks from './blocks';
import * as commands from './commands';
import * as common from './common';
import * as components from './components';
import * as documents from './documents';
import * as errors from './errors';
import * as folders from './folders';
import * as guide from './guide';
import * as scriptHelp from './scriptHelp';
import * as icons from './icons';
import * as inspector from './inspector';
import * as kind from './kind';
import * as lattice from './lattice';
import * as languages from './languages';
import * as trade from './trade';
import * as loot from './loot';
import * as library from './library';
import * as localization from './localization';
import * as menu from './menu';
import * as nativeDialogs from './native';
import * as packs from './packs';
import * as preview from './preview';
import * as particleNative from './particleNative';
import * as particleInspector from './particleInspector';
import * as particlePreview from './particlePreview';
import * as project from './project';
import * as settings from './settings';
import * as shortcuts from './shortcuts';
import * as studio from './studio';
import * as workbench from './workbench';
import * as recent from './recent';
import * as recipe from './recipe';
import * as runtime from './runtime';

export const dictionaries = {
  'zh-CN': {
    ...assets.zh,
    ...scene.zh,
    ...agent.zh,
    ...motion.zh,
    ...voxel.zh,
    ...entity.zh,
    ...discovery.zh,
    ...inspectorTools.zh,
    ...controller.zh,
    ...blocks.zh,
    ...commands.zh,
    ...common.zh,
    ...compatibility.zh,
    ...components.zh,
    ...documents.zh,
    ...errors.zh,
    ...folders.zh,
    ...guide.zh,
    ...scriptHelp.zh,
    ...icons.zh,
    ...inspector.zh,
    ...kind.zh,
    ...bedrockNative.zh,
    ...uiDesigner.zh,
    ...lattice.zh,
    ...languages.zh,
    ...loot.zh,
    ...quest.zh,
    ...graph.zh,
    ...trade.zh,
    ...library.zh,
    ...localization.zh,
    ...menu.zh,
    ...nativeDialogs.zh,
    ...packs.zh,
    ...preview.zh,
    ...particleNative.zh,
    ...particleInspector.zh,
    ...particlePreview.zh,
    ...project.zh,
    ...settings.zh,
    ...shortcuts.zh,
    ...studio.zh,
    ...workbench.zh,
    ...recent.zh,
    ...recipe.zh,
    ...runtime.zh,
  },
  'en-US': {
    ...assets.en,
    ...scene.en,
    ...agent.en,
    ...motion.en,
    ...voxel.en,
    ...entity.en,
    ...discovery.en,
    ...inspectorTools.en,
    ...controller.en,
    ...blocks.en,
    ...commands.en,
    ...common.en,
    ...compatibility.en,
    ...components.en,
    ...documents.en,
    ...errors.en,
    ...folders.en,
    ...guide.en,
    ...scriptHelp.en,
    ...icons.en,
    ...inspector.en,
    ...kind.en,
    ...bedrockNative.en,
    ...uiDesigner.en,
    ...lattice.en,
    ...languages.en,
    ...loot.en,
    ...quest.en,
    ...graph.en,
    ...trade.en,
    ...library.en,
    ...localization.en,
    ...menu.en,
    ...nativeDialogs.en,
    ...packs.en,
    ...preview.en,
    ...particleNative.en,
    ...particleInspector.en,
    ...particlePreview.en,
    ...project.en,
    ...settings.en,
    ...shortcuts.en,
    ...studio.en,
    ...workbench.en,
    ...recent.en,
    ...recipe.en,
    ...runtime.en,
  },
} as const;
