import type { InjectionKey } from 'vue';

export type TextureFolder = 'items' | 'blocks' | 'particle' | 'entity';
export type ImportDestination=TextureFolder|'model'|import('../../../electron/platforms/bedrock/bedrock').MotionKind;
export const textureImport: InjectionKey<(file:File, folder:ImportDestination) => Promise<string>> = Symbol('textureImport');
