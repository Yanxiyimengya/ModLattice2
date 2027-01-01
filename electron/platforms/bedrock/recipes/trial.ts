import { visibleIndices, amount, baseId, isTag, reference, type Recipe, type Value } from './model';
import { object } from '../bedrock';
import { acceptsSmithing, smithingRule } from './smithing';

export type Trial = (Value | undefined)[];
export type Verdict = 'match' | 'mismatch' | 'indeterminate';
export function filledTrial(recipe: Recipe, size: number): Trial {
  if (recipe.mode !== 'shapeless') return recipe.inputs.map(s => s.value);
  const grid: Trial = Array(9).fill(undefined);
  let next = 0;
  const indices = visibleIndices(size);
  for (const { value } of recipe.inputs) if (value) {
    for (let i=0; i<amount(value) && next<indices.length; i++)
      grid[indices[next++]] = object(value) ? { ...value,count:1 } : value;
  }
  return grid;
}
function token(value: Value) {
  const raw = reference(value), id = baseId(raw);
  const data = object(value) && value.data !== undefined ? value.data : raw.slice(id.length+1) || 0;
  return (id.includes(':') ? id : 'minecraft:' + id) + ':' + data;
}
function pattern(cells: Trial, mirror = false) {
  const rows = [0,3,6].map(i => cells.slice(i,i+3).map(v => v ? token(v) : ''));
  const cols = [0,1,2].filter(i => rows.some(row => row[i]));
  if (!cols.length) return '';
  const y = [0,1,2].filter(i => rows[i].some(Boolean));
  return JSON.stringify(rows.slice(y[0],y.at(-1)! + 1).map(row => {
    const line = row.slice(cols[0],cols.at(-1)! + 1);
    return mirror ? line.reverse() : line;
  }));
}
// A local check of this recipe alone. Leave unknown tags and wildcard
// aux values unresolved instead of guessing which items they match.
export function matchInputs(recipe: Recipe, trial: Trial, size: number,
    tagsFor?: (id:string) => readonly string[] | undefined, target=recipe.number): Verdict {
  const expected = filledTrial(recipe,size);
  if (recipe.type === 'smithing_trim') {
    for (const slot of recipe.inputs) {
      const item = trial[slot.index];
      if (!item) return 'mismatch';
      if (!isTag(slot.value) || isTag(item)) continue;
      const group = smithingRule(recipe.type,slot.role,target);
      const id = reference(item), tag = reference(slot.value);
      const tags = tagsFor?.(id);
      const member = group && tag === group.tag ? acceptsSmithing(group,id,tags) : tags?.includes(tag);
      if (member === false) return 'mismatch';
      if (member) expected[slot.index] = item;
    }
  }
  if ([...expected,...trial].some(v => isTag(v) || (object(v) && v.data === -1) || reference(v).endsWith(':-1')))
    return 'indeterminate';
  let match: boolean;
  if (recipe.type === 'shaped') {
    const input = pattern(trial);
    if (input === pattern(expected)) match = true;
    else if (input === pattern(expected,true)) {
      if (recipe.data.assume_symmetry === undefined) return 'indeterminate';
      match = recipe.data.assume_symmetry === true;
    } else match = false;
  } else if (recipe.type === 'shapeless') {
    const bag = (list: Trial) => JSON.stringify(list.flatMap(v => v ? [token(v)] : []).sort());
    match = bag(expected) === bag(trial);
  } else {
    match = expected.every((value,i) => value && trial[i] && token(value) === token(trial[i]!));
  }
  return match ? 'match' : 'mismatch';
}
