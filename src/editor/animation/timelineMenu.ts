import { ref, shallowRef, watch } from 'vue';
import { LMenu, type MenuItem } from 'lattice-ui';
import { t } from '../../../electron/i18n';
import { channels, roundTime, type Channel } from '../../../electron/platforms/bedrock/animation';
import type { AnimationEditor } from './editor';

export function useTimelineMenu(e:AnimationEditor, insert:(name:string,ch:Channel,time:number)=>void,
  fit:()=>void,fitSelection:()=>void) {
  const popup=ref<InstanceType<typeof LMenu>>();
  const items=shallowRef<MenuItem[]>([]);
  let commands=new Map<string,()=>void>();
  watch(()=>e.clip,()=>{ commands.clear();items.value=[]; });
  function execute(id:string) {
    const action=commands.get(id);
    commands.clear();
    action?.();
  }
  function open(event:MouseEvent,host:HTMLElement,cursor:number) {
    const target=event.target as Element;
    const row=target.closest<HTMLElement>('[data-bone],[data-track-bone]');
    const name=row?.dataset.bone??row?.dataset.trackBone;
    const channel=row?.dataset.channel as Channel|undefined;
    const bone=e.bones.find(b=>b.name===name);
    const track=bone?.tracks.find(tr=>tr.channel===channel);
    const stamp=target.closest<HTMLElement>('[data-time]')?.dataset.time;
    const hit=stamp!==undefined?track?.keys.find(k=>k.time===Number(stamp)):undefined;
    const time=hit?.time??(target.closest('.tree-cell')?roundTime(e.time):cursor);
    e.pause();
    if (hit) e.focusKey(hit);
    else {
      if (name) e.selectBone(name,channel);
      e.seek(time,false);
    }
    const next:MenuItem[]=[];
    commands=new Map();
    const line=()=>next.push({id:'line'+next.length,label:'',separator:true});
    function option(id:string,label:string,run:()=>void,props:Partial<MenuItem>={}):MenuItem {
      if(!props.disabled)commands.set(id,run);
      return {id,label,...props};
    }
    const when={time};
    const locked=e.locked;
    if (bone) {
      const choices=channel?[channel]:channels;
      for (const ch of choices) {
        const tr=bone.tracks.find(t=>t.channel===ch);
        if (hit && ch===channel)continue;
        const label=channel?t('motion.insertAt',when):t(`assets.${ch}`);
        next.push(option('insert-'+ch,label,()=>insert(bone.name,ch,time),{
          icon:'plus',shortcut:channel?undefined:t('motion.seconds',when),
          disabled:locked||!!tr&&(!tr.editable||tr.keys.some(k=>k.time===time))}));
      }
    } else if (e.bone) {
      next.push(option('insert',t('motion.insertAt',when),()=>insert(e.bone,e.channel,time),
        {icon:'plus',disabled:locked||!!e.track&&(!e.track.editable||e.track.keys.some(k=>k.time===time))}));
    }
    if (hit) {
      const keys=e.keys;
      const readOnly=!e.editableKeys;
      next.push(
        option('copy',t('commands.copy'),()=>e.action('copy'),{icon:'copy',shortcut:'Ctrl+C'}),
        option('cut',t('commands.cut'),()=>e.action('cut'),{shortcut:'Ctrl+X',disabled:readOnly}),
        option('duplicate',t('motion.duplicate'),()=>e.action('duplicate'),{shortcut:'Ctrl+D',disabled:readOnly}));
      line();
      const modes=['linear','catmullrom'] as const;
      next.push({id:'interpolation',label:t('motion.interpolation'),disabled:readOnly||!e.clip?.catmullrom,
        children:modes.map(interpolation=>option(interpolation,interpolation==='linear'?t('motion.linear'):'Catmull–Rom',
          ()=>e.edit({type:'interpolate',keys,interpolation}),{icon:keys.every(k=>k.interpolation===interpolation)?'check':undefined}))});
      const align=keys.map(k=>roundTime(Math.round(k.time*e.fps)/e.fps));
      const first=keys.reduce((a,k)=>Math.min(a,k.time),Infinity),last=keys.reduce((a,k)=>Math.max(a,k.time),0);
      const retime=(times:number[])=>{
        const primary=keys.indexOf(hit);
        if(e.edit({type:'retime',keys,times}))e.seek(roundTime(times[primary]));
      };
      next.push(option('align',t('motion.align'),()=>retime(align),
        {disabled:readOnly||keys.every((k,i)=>k.time===align[i])}));
      if (first!==last) next.push(option('reverse',t('motion.reverse'),()=>retime(keys.map(k=>first+last-k.time)),{disabled:readOnly}));
      next.push(option('zoomKeys',t('motion.zoomSelection'),fitSelection,{shortcut:'Shift+F'}));
      line();
      next.push(option('delete',t('motion.delete'),()=>e.action('delete'),{icon:'trash',shortcut:'Delete',disabled:readOnly}));
    } else {
      // A single-bone clipboard can target a different bone. Never reinterpret
      // a rotation as a translation or flatten multi-bone timings.
      const source=e.clipboard;
      const canTarget=bone && source.every(k=>k.bone===source[0].bone);
      const paste=canTarget?source.map(k=>({...k,bone:bone.name})):source;
      next.push(option('paste',t('motion.pasteAt',when),()=>e.edit({type:'paste',keys:paste,time}),
        {disabled:locked||!source.length||!!channel && !!canTarget && source.every(k=>k.channel!==channel)}));
      if (bone) {
        line();
        const group=track?.keys??bone.tracks.flatMap(t=>t.keys);
        next.push(option('selectRow',t(track?'motion.selectTrack':'motion.selectBoneKeys'),()=>e.selectGroup(group),{disabled:!group.length}));
        if (track) next.push(option('removeTrack',t('motion.remove'),
          ()=>e.edit({type:'removeTrack',bone:track.bone,channel:track.channel}),{icon:'trash',disabled:locked||!track.editable}));
      } else {
        next.push(option('selectAll',t('commands.selectAll'),()=>e.action('selectAll'),{shortcut:'Ctrl+A'}));
        next.push(option('zoomKeys',t('motion.zoomSelection'),fitSelection,{shortcut:'Shift+F',disabled:!e.keys.length}));
        next.push(option('fit',t('motion.fit'),fit));
      }
    }
    items.value=next;
    popup.value?.openAt(event,host);
  }
  return {popup,items,open,execute};
}
