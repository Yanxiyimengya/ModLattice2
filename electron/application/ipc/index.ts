import { envelope, tuple, type Rule } from './guard';

/** Keep message validation independent of the desktop's channel catalog. */
export function channelValidation<Channel extends string>(channels:Readonly<Record<Channel,readonly Rule[]>>, byteLength:(value:string)=>number) {
  function isChannel(name:string):name is Channel { return Object.hasOwn(channels,name); }
  const desktopChannels = Object.freeze(Object.keys(channels).filter(isChannel));

  function validate(channel:Channel,args:unknown[]) {
    if (!isChannel(channel)) throw new Error('Invalid application channel');
    envelope(args,channel,byteLength);
    tuple(...channels[channel])(args,channel);
  }
  return {desktopChannels,isChannel,validate};
}

export function closeResponse(args:unknown[]):args is [number,'received'|'cancelled'|'released'|'failed'] {
  return args.length === 2 && Number.isSafeInteger(args[0]) && typeof args[1] === 'string'
    && ['received','cancelled','released','failed'].includes(args[1]);
}
