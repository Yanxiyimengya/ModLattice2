import type { Upload } from '../tasks';

// Platforms register their transport by ID. The shared agent supplies no default.
export interface EditorRegistry {}
export type EditorId = keyof EditorRegistry;

export interface EditorExtensions<NativeKind extends string, Resources, Preview> {
  readonly nativeKind: NativeKind;
  readonly resources: Resources;
  readonly preview: Preview;
}

export type InputFile<P extends EditorId> = Upload<EditorRegistry[P]['nativeKind']>;
