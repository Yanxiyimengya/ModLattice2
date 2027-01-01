// Semantic annotations absent from JSON Schema. Asterisks match array indices only.
export type ItemRef = 'stack' | 'block' | 'entity' | 'icon';
export type Path = (string|number)[];
const rules: Record<string,ItemRef> = {
  icon:'icon', 'icon.texture':'icon',
  'food.using_converts_to':'stack', 'shooter.ammunition.*.item':'stack',
  'repairable.repair_items.*.items.*':'stack', 'repairable.repair_items.*.*':'stack',
  'storage_item.allowed_items.*':'stack', 'storage_item.banned_items.*':'stack',
  'entity_placer.entity':'entity', 'projectile.projectile_entity':'entity',
  'block_placer.block':'block', 'seed.crop_result':'block', 'seed.plant_at.*':'block',
};
for (const path of ['digger.destroy_speeds.*.block','block_placer.use_on.*','entity_placer.dispense_on.*','entity_placer.use_on.*']) {
  rules[path] = rules[path+'.name'] = 'block';
}
export function itemReference(key:string,path:Path):ItemRef|undefined {
  if (!key.startsWith('minecraft:') || /[.*]/.test(key)) return;
  if (key==='minecraft:icon' && path[0]==='textures' && path.length===2) return 'icon';
  if (path.some(k=>typeof k==='string' && /[.*]/.test(k))) return;
  const id = [key.slice(10),...path.map(k=>typeof k==='number'?'*':k)].join('.');
  return Object.hasOwn(rules,id) ? rules[id] : undefined;
}

export function walkItemReferences(key:string,component:unknown,visit:(type:ItemRef,value:string,path:Path)=>void) {
  if (!key.startsWith('minecraft:')) return;
  function walk(value:unknown,path:Path) {
    if (typeof value==='string') {
      const type = itemReference(key,path);
      if (type && value) visit(type,value,path);
    } else if (path.length<4 && value && typeof value==='object') {
      if (Array.isArray(value)) value.forEach((v,i)=>walk(v,[...path,i]));
      else for (const [name,child] of Object.entries(value)) walk(child,[...path,name]);
    }
  }
  walk(component,[]);
}
