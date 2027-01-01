import { createDesktopIpc } from './ipc/desktop';
import { projectRules } from '../platforms/bedrock/editor/ipc';

export const {desktopChannels,invoke,validate,isChannel,closeResponse}=createDesktopIpc(projectRules);
export type { DesktopCalls } from './ipc/desktop';
