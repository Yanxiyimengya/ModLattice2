import { cap } from '@example/limits'

export function run({ maxStackSize }) {
  const value = cap(maxStackSize, 12)
  return value === maxStackSize ? null : { kind: 'item.setMaxStackSize', value }
}
