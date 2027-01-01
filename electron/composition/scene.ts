import { Worker } from 'node:worker_threads';
import path from 'node:path';
import { verifyView } from '../hosts/application/writes';
import { SceneService, type SceneHost } from '../platforms/bedrock/world/service';
export { previewResource, allowsDocumentation } from '../platforms/bedrock/editor/pages';

export function createSceneService(io: Pick<SceneHost, 'current' | 'choose' | 'save'>) {
  return new SceneService({
    ...io,
    verify:verifyView,
    worker: () => new Worker(path.join(__dirname, '../platforms/bedrock/world/worker.js')),
  });
}
