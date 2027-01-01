import {matches} from '../../electron/platforms/bedrock/discovery/native';
import {display,type Message} from '../../electron/i18n';

export function componentMatch(query:string,key:Message['key'],...words:(string|undefined)[]){
  return matches(query,...words,display({key} as Message,'zh-CN'),display({key} as Message,'en-US'));
}

// Wait for the picker to return focus, then reveal only the newly edited group.
export function revealComponent(container:HTMLElement|undefined,id:string){
  requestAnimationFrame(()=>{
    if(!container?.isConnected)return;
    const group=container.querySelector<HTMLElement>('[data-group="'+CSS.escape(id)+'"]');
    group?.querySelector<HTMLElement>('input:enabled,select:enabled,.l-property-header')?.focus({preventScroll:true});
    group?.querySelector('.l-property-header')?.scrollIntoView({block:'nearest'});
  });
}
