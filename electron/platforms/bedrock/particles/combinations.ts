// All seven pinned packs pair motion_dynamic with parametric rotation,
// and portal_reverse pairs a finite once lifetime with expression gating.
// They don't establish that two independent rate/shape definitions compose.
export function particlePair(a:string,b:string) {
  const ids=[a,b].map(k=>k.replace(/^minecraft:/,''));
  return ids.includes('particle_motion_dynamic') && ids.includes('particle_motion_parametric')
    || ids.includes('emitter_lifetime_once') && ids.includes('emitter_lifetime_expression');
}
