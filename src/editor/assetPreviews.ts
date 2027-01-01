import { h, type FunctionalComponent } from 'vue';
import type { DiskFile } from '../../electron/api';
import type { Asset, Entry } from '../../electron/platforms/bedrock/bedrock';
import ImagePreview from './ImagePreview.vue';
import AnimationSummary from './animation/AnimationSummary.vue';

interface PreviewProps {
  entry: Entry;
  disk: DiskFile;
  session: string;
  preview?: string;
  loop?: boolean;
}

// The asset inspector supplies a disk snapshot. Providers never open editor tabs.
// The model canvas has a persistent lifetime across asynchronous disk reads.
export const assetPreviews: Record<Exclude<Asset,'model'>, FunctionalComponent<PreviewProps>> = {
  texture: ({ disk, entry }) => h(ImagePreview, { disk, path: entry.path, label: entry.label }),
  controller: ({ entry }) => h('code', entry.controllers?.join(', ')),
  behaviorController: ({ entry }) => h('code', entry.controllers?.join(', ')),
  behaviorAnimation: ({ entry }) => h('code', entry.animations?.join(', ')),
  animation: ({ disk, preview }) => h(AnimationSummary, { source: disk.content, initial: preview }),
  audio: ({ disk, loop }) => h('audio', { controls: true, src: disk.content, loop, preload: 'metadata' }),
};
