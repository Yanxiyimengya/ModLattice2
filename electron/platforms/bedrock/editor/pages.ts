import { creatorDocs } from '../../../api';
import { components, docsURL } from '../components';
import { previewReference } from '../previewReference';
import { localAppearance } from '../entities/preview';

export function allowsDocumentation(url: string) {
  return url === creatorDocs || components.some(rule => docsURL(rule) === url);
}

// The renderer may identify a local reference, never an arbitrary file.
export function previewResource(address: string, data: () => string) {
  if (address === 'modlattice://app/preview/java-26.3') return previewReference(data());
  const url = new URL(address);
  if (url.protocol !== 'modlattice:' || url.host !== 'app' || url.username || url.password || url.pathname !== '/preview/bedrock-entity') return;
  const query = url.searchParams;
  return localAppearance(query.get('geometry') ?? '', query.get('texture') ?? '', query.get('version') ?? '');
}
