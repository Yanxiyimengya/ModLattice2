import { read as readField, record as fields } from '../../../serialization/values';
import {versionNumber} from '../compatibility/target';
import { object } from '../bedrock';

export type StateValue = boolean | number | string;
export type Selection = Record<string, StateValue>;
export const blockKey = 'minecraft:block';
export const placement = 'minecraft:placement_direction';
export const cardinal = 'minecraft:cardinal_direction';
export const facing = 'minecraft:facing_direction';
export const multi = 'minecraft:multi_block';
export const multiPart = 'minecraft:multi_block_part';
export const sixteen = 'minecraft:sixteen_way_rotation';
export const partCount = (n:unknown) => Number.isInteger(n) ? Math.min(4,Math.max(2,Number(n))) : 2;
export const headings = ['north', 'south', 'west', 'east'] as const;
export const angles = { north: 0, south: 180, west: 90, east: -90 };
export const conditionFor = (key: string, value: StateValue) =>
  "q.block_state('" + key + "') == " + (typeof value === 'string' ? "'" + value + "'" : String(value));

export function stateValues(raw: unknown): StateValue[] {
  if (object(raw)) {
    const { min, max } = fields(raw.values);
    if (typeof min==='number' && typeof max==='number' && Number.isInteger(min) && Number.isInteger(max) && min <= max && max - min < 16)
      raw = Array.from({ length: max - min + 1 }, (_, i) => min + i);
  }
  if (!Array.isArray(raw) || !raw.length || raw.length > 16 || new Set(raw).size !== raw.length) return [];
  return raw.every(v => typeof v === typeof raw[0] && (typeof v === 'boolean'
    || (typeof v === 'string' && v.length > 0) || (Number.isInteger(v) && v >= -2147483648 && v <= 2147483647))) ? raw : [];
}
export function definitions(description: Record<string, unknown>) {
  const states = new Map<string, StateValue[]>();
  if (object(description.states)) for (const [key, raw] of Object.entries(description.states)) states.set(key, stateValues(raw));
  const traits = description.traits;
  const enable = (trait: string, key: string, values: StateValue[]) => {
    const enabled = readField(traits,trait,'enabled_states');
    if (Array.isArray(enabled) && enabled.includes(key)) states.set(key, values);
  };
  enable(placement, cardinal, [...headings]);
  enable(placement, facing, [...headings, 'up', 'down']);
  enable(placement, sixteen, Array.from({length:16},(_,i)=>i));
  enable(multi, multiPart, Array.from({length:partCount(readField(traits,multi,'parts'))},(_,i)=>i));
  enable('minecraft:placement_position', 'minecraft:block_face', [...headings, 'up', 'down']);
  enable('minecraft:placement_position', 'minecraft:vertical_half', ['bottom', 'top']);
  return states;
}
// A permutation-specific rule cannot be inferred from the base components.
export function waterRule(data:Record<string,unknown>,format:unknown){
  if(versionNumber(format)<versionNumber('1.21.60')||data.permutations!==undefined&&(
    !Array.isArray(data.permutations)||data.permutations.some((p:unknown)=>readField(p,'components','minecraft:liquid_detection')!==undefined)))return false;
  const rules=readField(data,'components','minecraft:liquid_detection','detection_rules');
  if(!Array.isArray(rules))return false;
  const water=rules.filter(r=>r?.liquid_type==='water');
  return water.length===1&&water[0].can_contain_liquid===true;
}
export function stateSchema(description:Record<string,unknown>) {
  return [...definitions(description)].map(([name,values])=>({name,values}));
}
export function stateSelection(description: Record<string, unknown>, chosen: Selection) {
  return Object.fromEntries([...definitions(description)].filter(([, values]) => values.length)
    .map(([name, values]) => [name, values.includes(chosen[name]) ? chosen[name] : values[0]])) as Selection;
}

// Deliberately bounded Molang subset. Never compile user expressions as JavaScript.
// Unknown syntax is distinct from false, including on the RHS of && and ||.
export function condition(source: unknown, selection: Selection) {
  const references = new Set<string>();
  let missing = false;
  let invalid = false;
  function parse() {
    if (typeof source !== 'string' || !source.trim() || source.length > 4096) throw Error();
    const tokens = source.match(/'[^'\r\n]*'|(?:q|query)\.block_state|true|false|-?(?:\d*\.)?\d+|==|!=|>=|<=|&&|\|\||[^\s]/gi) ?? [];
    let cursor = 0;
    function take(token: string) {
      if (tokens[cursor] !== token) return false;
      cursor++;
      return true;
    }
    const expect = (token: string) => { if (!take(token)) throw Error(); };
    const quoted = (s: string) => /^'[^']*'$/.test(s);
    function atom(depth: number): StateValue {
      if (depth > 48) throw Error();
      if (take('!')) return !atom(depth + 1);
      if (take('(')) {
        const result = expr(depth + 1, 1);
        expect(')');
        return result;
      }
      const token = tokens[cursor++];
      if (!token) throw Error();
      if (quoted(token)) return token.slice(1,-1);
      if (/^(?:true|false)$/i.test(token)) return token.toLowerCase() === 'true';
      if (Number.isFinite(+token)) return +token;
      if (!/^(?:q|query)\.block_state$/i.test(token)) throw Error();
      expect('(');
      const name = tokens[cursor++];
      if (!quoted(name)) throw Error();
      expect(')');
      const key = name.slice(1, -1);
      references.add(key);
      if (!Object.hasOwn(selection, key)) missing = true;
      return selection[key] ?? false;
    }
    const priorities = new Map([['||',1],['&&',2],['==',3],['!=',3],['<',4],['>',4],['<=',4],['>=',4]]);
    const comparable = (v: StateValue) => typeof v === 'boolean' ? Number(v) : v;
    function expr(depth: number, min: number): StateValue {
      let left = atom(depth);
      while ((priorities.get(tokens[cursor]) ?? 0) >= min) {
        const op = tokens[cursor++];
        const right = expr(depth, priorities.get(op)! + 1);
        const a = comparable(left), b = comparable(right);
        switch (op) {
          case '==': left = a === b; break;
          case '!=': left = a !== b; break;
          case '<': left = a < b; break;
          case '>': left = a > b; break;
          case '<=': left = a <= b; break;
          case '>=': left = a >= b; break;
          case '&&': left = !!a && !!b; break;
          case '||': left = !!a || !!b; break;
        }
      }
      return left;
    }
    const result = expr(0, 1);
    if (cursor !== tokens.length) throw Error();
    return !!result;
  }
  let result: boolean | undefined;
  try { result = parse(); } catch { invalid = true; }
  return { references, unsupported: invalid, matches: invalid || missing ? undefined : result };
}

export function resolveState(block: Record<string, unknown>, chosen: Selection) {
  const selection = stateSelection(fields(block.description), chosen);
  const active: number[] = [];
  const uncertain: number[] = [];
  const data = { ...fields(block.components) };
  if (Array.isArray(block.permutations)) block.permutations.forEach((p: unknown, index: number) => {
    const { matches } = condition(readField(p,'condition'), selection);
    if (matches === undefined) uncertain.push(index);
    const components=readField(p,'components');
    if (matches && object(components)) {
      active.push(index);
      // Later matches replace entire components, they do not deep-merge material maps.
      for (const key of Object.keys(components)) Object.defineProperty(data, key, {
        value: components[key], enumerable: true, configurable: true, writable: true,
      });
    }
  });
  return { data, selection, active, uncertain };
}
