import { inject, provide, reactive, type ComputedRef, type InjectionKey } from 'vue';

interface Inspector {
  advanced: Set<string>;
  curves: ComputedRef<string[]>;
  texture: ComputedRef<string | undefined>;
  session: string;
}
const key: InjectionKey<Inspector> = Symbol('particle inspector');
export function provideInspector(info: Omit<Inspector,'advanced'>) {
  provide(key, { ...info, advanced:reactive(new Set<string>()) });
}
export const useInspector = () => inject(key)!;
