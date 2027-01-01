import { createScanner, visit } from 'jsonc-parser';
import { failure } from '../../../i18n';

// Some Mojang examples contain commented-out offers and trailing commas.
// Remove only trailing commas on import. Comments and other source tokens stay intact.
export function importText(text: string) {
  const raw = text.replace(/^\uFEFF/, '');
  visit(raw, { onError: () => { throw failure('errors.invalidJson'); } }, { allowTrailingComma:true });
  const source = raw;
  const scanner = createScanner(source, true);
  const commas: number[] = [];
  let comma = -1;
  while (scanner.getPosition() < source.length) {
    scanner.scan();
    const offset = scanner.getTokenOffset(), token = source[offset];
    if (comma >= 0 && (token === '}' || token === ']')) commas.push(comma);
    comma = token === ',' ? offset : -1;
  }
  if (!commas.length) return text;
  let start = 0, result = text.slice(0,text.length-raw.length);
  for (const at of commas) { result += source.slice(start,at); start = at+1; }
  return result + source.slice(start);
}

export const initialTrade = () => ({
  tiers:[{ total_exp_required:0, trades:[{
    wants:[{ item:'minecraft:emerald', quantity:1, price_multiplier:.05 }],
    gives:[{ item:'minecraft:bread', quantity:6 }],
    trader_exp:1, max_uses:12, reward_exp:true,
  }] }],
});
