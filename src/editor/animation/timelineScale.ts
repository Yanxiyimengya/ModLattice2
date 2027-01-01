import { computed, nextTick, ref, watch, type Ref } from 'vue';
import { roundTime } from '../../../electron/platforms/bedrock/animation';
import type { AnimationEditor } from './editor';

const inset=16;
const clamp=(n:number,lo:number,hi:number)=>Math.max(lo,Math.min(n,hi));

export function useTimelineScale(e:AnimationEditor, scroller:Ref<HTMLElement|undefined>, header:Ref<HTMLElement|undefined>) {
  const width=ref(400), zoom=ref(1), offset=ref(0);
  const usable=computed(()=>Math.max(1,width.value-2*inset));
  const limit=computed(()=>Math.min(1024,4000000/usable.value));
  const pps=computed(()=>usable.value*zoom.value/e.range);
  const span=computed(()=>usable.value*zoom.value+2*inset);
  const x=(time:number)=>inset+time*pps.value;
  const at=(pixel:number)=>clamp((pixel-inset)/pps.value,0,e.range);
  const overview=computed(()=>({
    start:clamp(offset.value/(span.value-2*inset),0,1-1/zoom.value), length:1/zoom.value,
  }));
  const interval=computed(()=>{
    const raw=Math.max(.000001,63/pps.value);
    const unit=10**Math.floor(Math.log10(raw));
    return ([1,2,5,10].find(n=>n*unit>=raw)??10)*unit;
  });
  const ticks=computed(()=>{
    const marks:number[]=[];
    const start=Math.max(0,Math.floor((offset.value-inset)/pps.value/interval.value));
    for (let i=0;i<width.value/60+3;i++) {
      const time=roundTime((i+start)*interval.value);
      if (time<=e.range) marks.push(time);
    }
    return marks;
  });

  // Zoom is relative to the fitted sheet, so a change of dock width can't
  // change which fraction of the clip the overview represents.
  let pending=0;
  async function place(scale:number, moment:number, anchor:number) {
    const el=scroller.value;
    const request=++pending;
    zoom.value=clamp(scale,1,limit.value);
    await nextTick();
    if (!el || el!==scroller.value || request!==pending) return;
    el.scrollLeft=x(moment)-anchor;
    offset.value=el.scrollLeft;
  }
  function adjust(scale:number,pointer?:number) {
    const left=scroller.value?.scrollLeft??0;
    const head=x(e.time)-left;
    const anchor=pointer??(head>=inset && head<=width.value-inset?head:width.value/2);
    e.follow=false;
    void place(scale,at(left+anchor),anchor);
  }
  function setWindow(start:number,length:number) {
    e.follow=false;
    void place(1/length,start*e.range,inset);
  }
  function fit() {
    e.follow=true;
    void place(1,0,inset);
  }
  function fitSelection() {
    if (!e.keys.length) return;
    let first=Infinity,last=0;
    for (const k of e.keys) { first=Math.min(first,k.time);last=Math.max(last,k.time); }
    e.follow=false;
    void place(.85*e.range/Math.max(last-first,4/e.fps), (first+last)/2,width.value/2);
  }
  function wheel(event:WheelEvent) {
    const el=scroller.value!;
    const unit=event.deltaMode===WheelEvent.DOM_DELTA_LINE?26:event.deltaMode===WheelEvent.DOM_DELTA_PAGE?el.clientHeight:1;
    const dx=event.deltaX*unit,dy=event.deltaY*unit;
    const target=event.target as Element;
    if (event.ctrlKey||event.metaKey||(!event.shiftKey && target.closest('.ruler-row') && Math.abs(dy)>Math.abs(dx))) {
      const pos=event.clientX-header.value!.getBoundingClientRect().right;
      adjust(zoom.value*Math.exp(-(dy||dx)*.0028),pos<0?undefined:clamp(pos,inset,width.value-inset));
    } else if (event.shiftKey || Math.abs(dx)>Math.abs(dy)) {
      e.follow=false;
      el.scrollLeft+=dx||dy;
    } else el.scrollTop+=dy;
  }
  watch(width,(_,prev)=>{
    if (zoom.value===1 || e.follow || !prev) return;
    const fraction=offset.value/(Math.max(1,prev-2*inset)*zoom.value);
    void place(zoom.value,fraction*e.range,inset);
  },{flush:'sync'});
  watch(()=>[e.time,e.follow,width.value],()=>{
    const el=scroller.value;
    if (!el||!e.follow||zoom.value===1) return;
    const pos=x(e.time),margin=Math.min(width.value*.18,85);
    if (pos>el.scrollLeft+width.value-margin) el.scrollLeft=pos-width.value+margin;
    else if (pos<el.scrollLeft+inset) el.scrollLeft=pos-margin;
  });
  return { zoom,limit,width,offset,pps,span,x,at,overview,interval,ticks,adjust,setWindow,fit,fitSelection,wheel };
}
