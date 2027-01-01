import path from 'node:path';

// Shared local roots for read-only, version-specific vanilla previews.
export function sampleFolders(tag:string) {
  const configured=process.env.MODLATTICE_BEDROCK_SAMPLES;
  const root=configured && path.isAbsolute(configured)?configured:undefined;
  return new Set([...(root?[root,path.join(root,tag)]:[]),
    path.resolve('.cache/native-research/samples',tag),
    path.resolve(__dirname,'../../../../.cache/native-research/samples',tag)]);
}
