import { ReleasedRead } from '../../application/sessionRead';
import type { CancelledRead } from '../../api';
import { publicFailure } from '../../application/ipc/failure';
import type { DesktopCalls } from './desktop';

type Channel = keyof DesktopCalls;
const resourceArgument: Partial<Record<Channel, number>> = {
  readDocument:1, saveDocument:1, readPixels:1, savePixels:1, registerIcon:1, registerTerrain:1, originalAsset:1, changeAsset:1, copySubpack:2,
};

export function desktopFailure(channel:Channel, args:readonly unknown[], error:unknown) {
  return publicFailure(channel,()=>{
    const index=resourceArgument[channel];
    return index===undefined?undefined:args[index];
  },error);
}

export function cancelledRead(channel: Channel, args: readonly unknown[], error: unknown): CancelledRead | undefined {
  if (channel !== 'catalog' && channel !== 'projectHistory' && channel !== 'projectBuild') return;
  if (!(error instanceof ReleasedRead) || error.channel !== channel || error.session !== args[0]) return;
  if (channel === 'catalog' && args.length !== 1) return;
  if (channel === 'projectHistory' && (args.length !== 2 || args[1] !== 'status')) return;
  if (channel === 'projectBuild') {
    const request = args[1];
    if (args.length !== 2 || !request || typeof request !== 'object' ||
      Object.getOwnPropertyDescriptor(request, 'type')?.value !== 'list' || Reflect.ownKeys(request).length !== 1) return;
  }
  return {
    channel, cancelledSession: error.session,
    error: 'ML2:' + JSON.stringify({ ...error.detail, location: { channel, code: channel + '-released' } }),
  };
}
