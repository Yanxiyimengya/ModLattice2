import type { Mode } from './protocol';

export const planCommand = '/plan';

// /plan applies to one turn. A nested local command stays on the device.
export function compose(text: string, base: Mode) {
  const source = text.trim();
  const plan = source.startsWith(planCommand) && !/\S/.test(source.charAt(planCommand.length));
  const goal = plan ? source.slice(planCommand.length).trimStart() : source;
  const mode: Mode = plan ? 'plan' : base;
  return { goal, mode, plan, direct: goal.startsWith('/') };
}
