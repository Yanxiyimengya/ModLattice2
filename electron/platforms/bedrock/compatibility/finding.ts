import type { Message } from '../../../i18n';

// Preserve typed path segments and original parameters across localization.
// The consumer additionally compares path, source, code and severity.
export function findingKey(field: readonly (number | string)[], message: Message) {
  if (!field.length) return;
  return JSON.stringify([field, message.key, message.params]);
}
