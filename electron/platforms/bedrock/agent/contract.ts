import type { EditorExtensions, InputFile as RegisteredFile } from '../../../agent/editor/contract';
import type { PaintJob } from '../native/uiData';
import type { ResourceSave } from '../references/textures';

declare module '../../../agent/editor/contract' {
  interface EditorRegistry {
    readonly bedrock: EditorExtensions<'structure' | 'tga' | 'package', ResourceSave, PaintJob>;
  }
}

export type BedrockId = 'bedrock';
export type InputFile = RegisteredFile<BedrockId>;
