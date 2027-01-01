import type { InjectionKey, Ref } from 'vue';

// A host value belongs to one Vue app. Browsers without a desktop host
// fall back to the visibility of their own document.
export const windowVisibility: InjectionKey<Readonly<Ref<boolean | undefined>>> = Symbol('windowVisibility');
