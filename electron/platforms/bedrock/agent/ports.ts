import type { Tool } from '../../../agent/core/protocol';
import type { workspace } from '../../../workspace';

type Operations = ReturnType<typeof workspace>;
export type ProjectSession = NonNullable<ReturnType<Operations['view']>>;
export type NativeServices = Pick<Operations,
  'agentCommit' | 'agentIndex' | 'agentImport' | 'agentDocument' | 'agentDeletion' | 'agentMove' |
  'prepare' | 'inspectRuntime' | 'prepareItems' | 'checkPackage' | 'itemResources' | 'planLanguageSync'>;
export type EditorFiles = Pick<Operations['api'],
  'catalog' | 'readDocument' | 'listResources' | 'references' | 'saveDocument' | 'importAsset'>;
export type ProjectAccess = NativeServices & Pick<Operations,'undoAgentCreation'|'vfs'> & {
  current(): ProjectSession | undefined;
  api: EditorFiles;
};

export interface AgentPorts {
  renderParticles?:import('../particles/observation').ParticleRender;
  chooseDirectory(title:string, buttonLabel:string): Promise<string | undefined>;
  webTools(): Tool[];
}
