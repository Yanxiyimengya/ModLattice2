import type { HarnessOptions } from './core/harness';
import { en } from '../i18n/agent';

type Hint = NonNullable<HarnessOptions['hint']>;
type Key = keyof typeof en extends infer K ? K extends `agent.${infer Name}` ? Name : never : never;

export function toolHints(resolve: (...args: Parameters<Hint>) => Key | undefined): Hint {
  return (call, code) => {
    const key = resolve(call, code);
    return key && en[`agent.${key}`];
  };
}
