import { object, type Entry } from '../bedrock';
import { isController, plugin, type MotionKind } from '../compatibility/resources';
import { failure } from '../../../i18n';

type Pack = 'bp' | 'rp';
export function motionKind(controller: boolean, pack: Pack): MotionKind {
  return controller ? pack === 'bp' ? 'behaviorController' : 'controller'
    : pack === 'bp' ? 'behaviorAnimation' : 'animation';
}

// Inspect native locations only. A timeline may contain ordinary Molang on
// either side. Commands and actor events are server-side signals.
export function motionEvidence(doc: Record<string,unknown>, controller: boolean) {
  const root = controller ? 'animation_controllers' : 'animations';
  const evidence: Partial<Record<Pack, string[]>> = {};
  const definitions = doc?.[root];
  if (!object(definitions)) return evidence;
  function event(value: unknown, path: string[]) {
    const rows = Array.isArray(value) ? value : [value];
    if (rows.some(row => typeof row === 'string' && /^\s*[/@]/.test(row))) evidence.bp ??= path;
  }
  for (const [name,clip] of Object.entries(definitions)) {
    if (!object(clip)) continue;
    const base = [root,name];
    if (!controller) {
      for (const field of ['bones','particle_effects','sound_effects']) {
        if (Object.hasOwn(clip,field)) evidence.rp ??= [...base,field];
      }
      if (object(clip.timeline)) for (const [time,row] of Object.entries(clip.timeline))
        event(row,[...base,'timeline',time]);
    } else if (object(clip.states)) {
      for (const [id,state] of Object.entries(clip.states)) {
        if (!object(state)) continue;
        const at = [...base,'states',id];
        for (const field of ['particle_effects','sound_effects','blend_transition','blend_via_shortest_path']) {
          if (Object.hasOwn(state,field)) evidence.rp ??= [...at,field];
        }
        for (const field of ['on_entry','on_exit']) event(state[field],[...at,field]);
      }
    }
  }
  return evidence;
}

export type MotionOwner = Pick<Entry,'issue'|'animationOwner'|'animationRefs'>;
export function classifyMotion(doc: Record<string,unknown>, explicit?: MotionKind, native?: Pack, owners: MotionOwner[] = []) {
  const controller = Object.hasOwn(doc,'animation_controllers');
  if (controller && Object.hasOwn(doc,'animations')) throw failure('assets.mixedMotion');
  const table = controller ? doc.animation_controllers : doc.animations;
  if (!object(table) || !Object.keys(table).length) throw failure(controller ? 'ac.shape' : 'errors.animations');
  const {rp,bp} = motionEvidence(doc,controller);
  if (rp && bp) throw failure('assets.conflictingMotion',{rp:rp.join('.'),bp:bp.join('.')});
  const side = rp ? 'rp' : bp ? 'bp' : undefined;
  const pack = explicit ? plugin(explicit).pack : native;
  if (side && pack && side !== pack) {
    const kind = motionKind(controller,side);
    throw failure('assets.motionSide',{path:(rp ?? bp)!.join('.'),pack:side.toUpperCase(),kind:plugin(kind).label});
  }
  if (explicit && isController(explicit)!==controller)
    throw failure('assets.selectFile',{kind:plugin(explicit).label});
  const refs = new Set(owners.filter(o => !o.issue && Object.values(o.animationRefs ?? {}).some(id=>Object.hasOwn(table,id)))
    .map(o=>o.animationOwner?.side).filter(p=>p!==undefined));
  const resolved = side ?? pack ?? (refs.size===1 ? [...refs][0] : undefined);
  return {kind: motionKind(controller,resolved ?? 'rp'), needsPack: !resolved, choices:Object.keys(table)};
}
