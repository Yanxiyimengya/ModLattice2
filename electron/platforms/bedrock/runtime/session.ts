import type { ProjectInfo } from '../../../api';
import { bedrock, windowsHost, type Host } from './index';
import { profile } from './config';
import { nodeRuntime } from '../../../hosts/application/runtime';
import { RuntimeManager } from '../../../runtime/manager';
import type { RuntimeEvent } from '../../../runtime/protocol';

export { windowsHost };

// Desktop composition root. The manager and IPC protocol know no native
// configuration types. Existing editor resource pickers need the active
// Bedrock authorization list, never a renderer-provided directory.
export class Runtime extends RuntimeManager<AbortSignal> {
  constructor(directory: string, publish: (event: RuntimeEvent) => void, host = windowsHost, openLog?: Host['open']) {
    super(nodeRuntime(directory), publish, [bedrock(host, openLog)]);
  }

  async dependencyFolders(project: ProjectInfo) {
    const { data } = await this.read(project);
    const id = data.selected;
    return id?.startsWith('bedrock:') ? profile(data.profiles[id], id.slice('bedrock:'.length)).dependencies : [];
  }
}
