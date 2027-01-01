import { ProjectStore, type ProjectEdit } from '../../kernel';
import { nodeHost } from './host';
import { NodeStorage } from './storage';

export { uuid, digest, nodeHost } from './host';
export { createBuildCache } from './cache';
export { NodeStorage, recoverProject } from './storage';

export function createProject(root: string, edits: readonly ProjectEdit[]): Promise<ProjectStore> {
  return ProjectStore.create(nodeHost, new NodeStorage(root), edits);
}

export function openProject(root: string): Promise<ProjectStore> {
  return ProjectStore.open(nodeHost, new NodeStorage(root));
}
